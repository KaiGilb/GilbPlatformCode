// @vitest-environment node
/**
 * Live code turns on the page side (background job runtime, increment 2, Batch B): the first reply resolves sendTurn while the job runs on, every later
 * reply, bg_status, bg_died and turn_end reaches onEvent, the page re-attaches by itself and gets each event exactly once, and the person's next message
 * goes into the running session.
 * Spec: Background job runtime — V1 Reply.Promptness (seconds from the CLI `result` to the text in the chat; Goal <= 2 s, Tolerable <= 30 s),
 * V2 Job.Survival (% of code jobs up to 10 h that end only by their own end or Stop; Goal 100 %, Tolerable 95 %),
 * V3 Message.ExactlyOnce (messages lost or doubled per 100 re-attaches; Goal 0, Tolerable 0.5), A9 Stop, A12 re-attach.
 *
 * MOCK, every test: the CLI is a stand-in (fake-claude-stream.mjs of the bridge unit) replaying lines the real CLI printed, behind the REAL bridge built from
 * this worktree (bridge/bridge.mjs) over real HTTP; GilbPlatform is a stub; the tests marked "stub bridge" answer the bridge's side from a script too.
 * The real CLI is exercised by the real runs of the increment's progress notes, not by CI.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createBridge } from "@kaigilb/gilbplatformcode-claude-code-bridge/bridge.mjs";
import { ClaudeCodeBridgeError, MAX_USER_TEXT, createClaudeCodeClient, type ClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const FAKE_DIR = path.dirname(createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-claude-code-bridge/fake-claude.mjs"));
const STREAM = path.join(FAKE_DIR, "fake-claude-stream.mjs");
const ONESHOT = path.join(FAKE_DIR, "fake-claude.mjs");
const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const STUB = "http://127.0.0.1:47999"; // never contacted: the stub bridge tests answer every request themselves
const PRINCIPAL = "https://p.example/base";
const MSGS = [{ role: "user" as const, content: "go" }];
const realFetch = globalThis.fetch;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<NonNullable<T>> => {
  for (let i = 0; i < ms / 15; i++) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The first reply or fail fast: a sendTurn that waits for the stream to end (the old way) must not hang the suite. */
const within = <T>(p: Promise<T>, ms = 6000): Promise<T> => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`not settled within ${ms} ms`)), ms))]);

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, clear: () => m.clear(), get length() { return m.size; } } as Storage;
}
function mk(extra: Partial<Parameters<typeof createClaudeCodeClient>[0]> = {}, bridgeUrl = STUB): ClaudeCodeClient {
  return createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl, getAuthHeaders: async () => ({}), storage: memoryStorage(), ...extra });
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const of = (events: ClaudeCodeStreamEvent[], name: string) => events.filter((e) => e.event === name);
const data = (e: ClaudeCodeStreamEvent) => e.data as Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------- the real bridge with the stand-in CLI
let dir = "";
let bridge: { start(): Promise<number>; close(): Promise<void>; port: number; pairingCode: string } | undefined;
let logFile = "";
let ctlFile = "";
const calls: { method: string; url: string; body: string }[] = [];
const breakers: (() => void)[] = [];
const toCancel: ClaudeCodeClient[] = [];
const aborts: AbortController[] = [];
let holdHead = false;

const rows = (event: string): Record<string, unknown>[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.event === event) : []);
const ctl = (cmd: unknown) => fs.appendFileSync(ctlFile, JSON.stringify(cmd) + "\n");

/** Wraps the body of a response so the test can break it as a dropped network would: the reader gets an error, the bridge sees the page leave. */
function tap(res: Response): Response {
  const reader = res.body!.getReader();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) { ctrl = c; },
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      } catch { /* the breaker or the page cancelled it */ }
    },
    cancel() { void reader.cancel().catch(() => undefined); },
  });
  breakers.push(() => {
    try { ctrl.error(new TypeError("network lost")); } catch { /* already closed */ }
    void reader.cancel().catch(() => undefined);
  });
  return new Response(body, { status: res.status, headers: res.headers });
}

async function boot(env: Record<string, string> = {}, opts: Record<string, unknown> = {}, bin = STREAM): Promise<ClaudeCodeClient> {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "client-live-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  logFile = path.join(dir, "claude.log");
  ctlFile = path.join(dir, "ctl");
  const full = { ...process.env, FAKE_CLAUDE_LOG: logFile, FAKE_STREAM_CTL: ctlFile, FAKE_BG_SIGNAL: path.join(dir, "signal"), FAKE_BG_PROOF: path.join(dir, "proof"), FAKE_BG_ENVFILE: path.join(dir, "ceiling"), FAKE_BG_CLOCK: path.join(dir, "clock"), ...env };
  // The bridge is the one the worktree builds; liveCloseGraceMs is short so a finished job closes the CLI's stdin quickly.
  bridge = createBridge({ port: 0, claudeBin: bin, allowedOrigins: ["https://app.example"], workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: 120, log: () => undefined, ...opts, env: full } as never) as typeof bridge;
  await bridge!.start();
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ method: init.method ?? "GET", url: u, body: typeof init.body === "string" ? init.body : "" });
    if (u === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
    if (u === TOOL_URL) return json(200, { result: JSON.stringify({ vaults: ["v1"] }) });
    if (holdHead && init.method === "POST" && u.endsWith("/v1/turn")) {
      // The bridge gets the turn and starts it; the page never receives the answer's head, as when it is cut off before the first frame. It sees only its own abort.
      const sig = init.signal as AbortSignal;
      void realFetch(u, { ...init, signal: undefined });
      return new Promise<Response>((_, rej) => {
        const stop = () => rej(new DOMException("aborted", "AbortError"));
        if (sig.aborted) stop();
        else sig.addEventListener("abort", stop, { once: true });
      });
    }
    const res = await realFetch(u, init);
    return (init.method === "POST" && u.endsWith("/v1/turn")) || /\/events\?/.test(u) ? tap(res) : res;
  });
  const c = mk({}, `http://127.0.0.1:${bridge!.port}`);
  await c.pair(bridge!.pairingCode);
  toCancel.push(c);
  return c;
}
const turnsOnBridge = (c: ClaudeCodeClient) => c.listTurns();
/** Starts a live turn the way a page that is not the client would (no stream read here), and returns its id. */
async function rawLiveTurn(c: ClaudeCodeClient, prompt = "work", hold = false): Promise<string> {
  const ctlr = new AbortController();
  aborts.push(ctlr);
  const res = await realFetch(`http://127.0.0.1:${bridge!.port}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: { "content-type": "application/json", "x-bridge-secret": c.load()!.secret }, body: JSON.stringify({ system: "s", prompt, mode: "code", live: true }) });
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (!/turn_started[\s\S]*\n\n/.test(buf)) buf += dec.decode((await reader.read()).value ?? new Uint8Array());
  const turnId = /"turnId":"([0-9a-f]+)"/.exec(buf)![1]!;
  if (!hold) void reader.cancel().catch(() => undefined); // detach: a live turn runs on (a one-shot turn would end, so the test holds its stream)
  return turnId;
}

beforeEach(() => {
  breakers.length = 0;
});
afterEach(async () => {
  vi.useRealTimers();
  for (const a of aborts.splice(0)) a.abort();
  for (const c of toCancel.splice(0)) {
    try {
      for (const t of await c.listTurns()) await c.cancelTurn(t.turnId);
    } catch { /* the bridge is gone already */ }
  }
  vi.unstubAllGlobals();
  holdHead = false;
  await bridge?.close();
  bridge = undefined;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("live turn against the real bridge (stand-in CLI)", () => {
  // Spec: Background job runtime V1 Reply.Promptness — the first reply resolves sendTurn while the background task still runs.
  it("L1 a live sendTurn resolves with the first reply while the background task still runs; turnId and live are set (V1)", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const events: ClaudeCodeStreamEvent[] = [];
    const reply = await within(c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    expect(reply).toMatchObject({ role: "assistant", content: "started", payer: "person-claude-code", live: true });
    expect(typeof reply.turnId).toBe("string");
    expect(reply.turnId).not.toBe("");
    // The bridge still lists the turn, with its live fields (B10), and the CLI child is alive.
    const listed = await turnsOnBridge(c);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ turnId: reply.turnId, mode: "code", live: true, background: 1 });
    expect(listed[0]!.lastSeq).toBeGreaterThan(0);
    expect(alive(rows("run")[0]!.pid as number)).toBe(true);
    // The body asked for a live turn (top level), and only that turn did.
    const post = calls.find((x) => x.method === "POST" && x.url.endsWith("/v1/turn"))!;
    expect(JSON.parse(post.body)).toMatchObject({ live: true, mode: "code" });
    expect(of(events, "bg_status").map((e) => data(e).running)).toEqual([1]);
  });

  // Spec: Background job runtime V1 — each later result reaches the same chat without a click.
  it("L2 the second message arrives as one `reply` event with a seq; bg_status 1 then 0; turn_end finished", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const events: ClaudeCodeStreamEvent[] = [];
    const first = await within(c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    expect(of(events, "reply")).toEqual([]); // the message sendTurn resolved with is not also a reply event
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] });
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "the agent finished" });
    await until(() => of(events, "reply").length === 1);
    const r = data(of(events, "reply")[0]!);
    expect(r).toMatchObject({ role: "assistant", content: "the agent finished", turnId: first.turnId, payer: "person-claude-code" });
    expect(Number.isInteger(r.seq) && (r.seq as number) > 1).toBe(true);
    await until(() => of(events, "turn_end").length === 1);
    expect(data(of(events, "turn_end")[0]!)).toMatchObject({ turnId: first.turnId, code: 0, signal: null, reason: "finished" });
    expect(of(events, "bg_status").map((e) => data(e).running)).toEqual([1, 0]);
    expect(of(events, "reply")).toHaveLength(1);
  });

  // Spec: Background job runtime T2-5, V3 Message.ExactlyOnce — the page dedupes by seq across two re-attaches.
  it("L3 dedupe across two re-attaches at after=0: every message is delivered exactly once, seqs strictly increase (V3)", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const id = await rawLiveTurn(c); // the page that started it is gone (a reload): only attachTurn reads from now on
    const got: ClaudeCodeStreamEvent[] = [];
    const attachOnce = async (until_: () => boolean) => {
      const ac = new AbortController();
      const a = c.attachTurn(id, { after: 0, thread: "t", onEvent: (e) => got.push(e), signal: ac.signal });
      await until(until_);
      ac.abort(); // detach mid-way; the bridge keeps the turn
      await within(a.done);
    };
    const replies = () => of(got, "reply").map((e) => data(e).content);
    await attachOnce(() => replies().includes("started"));
    ctl({ cmd: "emit", lines: ["task_notification_completed"] });
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "two" });
    await sleep(300); // "two" is logged while no page reads
    await attachOnce(() => replies().includes("two")); // replays everything from 0; only "two" is new
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "three" });
    ctl({ cmd: "emit", lines: ["background_tasks_changed_empty"] });
    await sleep(500); // "three" is logged, the job ends
    await attachOnce(() => replies().includes("three"));
    expect(replies()).toEqual(["started", "two", "three"]);
    const seqs = of(got, "reply").map((e) => data(e).seq as number);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    // turn_started / start of the same turn were also delivered once, not three times.
    expect(of(got, "turn_started")).toHaveLength(1);
  });

  // Spec: Background job runtime V3 — a client with a seqStore pre-set to the last seq gets no replayed frame.
  it("L4 a new client whose seqStore holds the last seq gets no replayed frame, and asks after that seq", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const id = await rawLiveTurn(c);
    await until(async () => (await turnsOnBridge(c))[0]?.background === 1);
    await sleep(400); // the first reply is in the log too
    const last = (await turnsOnBridge(c))[0]!.lastSeq!;
    const store = new Map<string, number>([[id, last]]);
    const c3 = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: `http://127.0.0.1:${bridge!.port}`, getAuthHeaders: async () => ({}), storage: memoryStorage(), seqStore: { get: (t) => store.get(t), set: (t, s) => void store.set(t, s) } });
    c3.save(c.load()!.secret);
    toCancel.push(c3);
    const got: ClaudeCodeStreamEvent[] = [];
    const ac = new AbortController();
    aborts.push(ac);
    c3.attachTurn(id, { thread: "t", onEvent: (e) => got.push(e), signal: ac.signal });
    await until(() => calls.some((x) => /\/events\?after=/.test(x.url)));
    expect(calls.find((x) => /\/events\?/.test(x.url))!.url).toContain(`after=${last}`);
    await sleep(250);
    expect(got.filter((e) => e.event !== "heartbeat" && e.event !== "link")).toEqual([]); // nothing replayed
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "fresh" });
    await until(() => of(got, "reply").length === 1);
    expect(data(of(got, "reply")[0]!).content).toBe("fresh");
    expect(store.get(id)!).toBeGreaterThan(last); // and the store moved on
  });

  // Spec: Background job runtime A9 Stop — aborting the signal on a live turn calls /v1/turn/cancel and ends everything (the whole process group).
  it("L6 aborting opts.signal on a live turn calls /v1/turn/cancel; the turn leaves the list and the process group is gone (A9)", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const ac = new AbortController();
    const reply = await within(c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, signal: ac.signal }));
    ctl({ cmd: "spawn" });
    const gc = await until(() => rows("grandchildren")[0]);
    const pids = [rows("run")[0]!.pid as number, gc.sleepPid as number, gc.trapPid as number];
    expect(pids.every(alive)).toBe(true);
    ac.abort();
    await until(() => calls.some((x) => x.url.endsWith("/v1/turn/cancel")));
    expect(JSON.parse(calls.find((x) => x.url.endsWith("/v1/turn/cancel"))!.body)).toEqual({ turnId: reply.turnId });
    await until(async () => (await turnsOnBridge(c)).length === 0);
    await until(() => pids.every((p) => !alive(p)));
  });

  it("L6b a Stop before the first reply rejects the pending sendTurn with 499 and ends the turn", async () => {
    const c = await boot({ FAKE_STREAM_MANUAL: "1" });
    const ac = new AbortController();
    const p = c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, signal: ac.signal }).then(() => "answered", (e: unknown) => e);
    await until(async () => (await turnsOnBridge(c)).length === 1);
    ac.abort();
    expect(await within(p)).toMatchObject({ status: 499, message: "The turn was stopped." });
    await until(async () => (await turnsOnBridge(c)).length === 0);
  });

  // Spec: Background job runtime A12 — the page re-attaches by itself after a dropped stream.
  it("L8 a dropped stream: `link reconnecting` then `link attached`; no frame lost or doubled (V3)", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const events: ClaudeCodeStreamEvent[] = [];
    const first = await within(c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    const seenBefore = events.length;
    breakers.at(-1)!(); // the network drops
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] }); // while the page is away
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "while you were away" });
    await until(() => of(events, "link").some((e) => data(e).state === "reconnecting"));
    await until(() => of(events, "link").some((e) => data(e).state === "attached"), 5000);
    await until(() => of(events, "turn_end").length === 1);
    const states = of(events, "link").map((e) => data(e).state);
    expect(states.indexOf("reconnecting")).toBeLessThan(states.indexOf("attached"));
    expect(of(events, "link").every((e) => data(e).turnId === first.turnId)).toBe(true);
    expect(of(events, "reply").map((e) => data(e).content)).toEqual(["while you were away"]); // once, and the first message is not repeated
    expect(of(events, "bg_status").map((e) => data(e).running)).toEqual([1, 0]);
    const seqs = events.slice(seenBefore).filter((e) => typeof data(e).seq === "number").map((e) => data(e).seq as number);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  // Spec: Background job runtime A2 — the person's next message goes into the running session.
  it("L9 sendInput: sent reaches the session and its reply comes as a reply event; gone for an unknown turn; text is capped", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    const events: ClaudeCodeStreamEvent[] = [];
    const first = await within(c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    expect(await c.sendInput(first.turnId!, "What is 2+2?")).toEqual({ status: "sent" });
    await until(() => of(events, "reply").some((e) => data(e).content === "reply:What is 2+2?"));
    expect(await c.sendInput("0123456789abcdef", "hello")).toEqual({ status: "gone" });
    // An over-long text reaches the CLI cut to MAX_USER_TEXT (the same cap a new turn's text gets).
    expect(await c.sendInput(first.turnId!, "x".repeat(MAX_USER_TEXT + 500))).toEqual({ status: "sent" });
    const row = await until(() => rows("stdin")[2]);
    expect((row.text as string).length).toBe(MAX_USER_TEXT);
  });

  it("L9b sendInput on a bridge without live input (one-shot stand-in): queued with the bridge's notice", async () => {
    const c = await boot({}, { liveInput: false }, ONESHOT);
    const id = await rawLiveTurn(c, "BGWAIT", true); // asks for a live turn; this bridge keeps the one-shot way
    await until(() => rows("bgchild").length > 0);
    expect(await c.sendInput(id, "queued question")).toEqual({ status: "queued", notice: "Queued — will be sent when the background work ends. [Stop to end it now]" });
  });
});

/**
 * Batch T1: a live sendTurn asks the bridge's hello first (liveTurns AND toolClaims) and claims each tool call. The stub bridges of these tests answer both here and pass
 * every other request to the test's own script. (A3-11 scripts the hello itself and does not use this.)
 */
function claimingFetch(inner: (url: string, init?: RequestInit) => unknown) {
  return async (url: string, init?: RequestInit) => {
    if (url === `${STUB}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "b", codeTurns: true, workspace: true, liveTurns: true, toolClaims: true });
    if (url === `${STUB}/v1/tool-claim`) return json(200, { toolContext: { principal: PRINCIPAL, fields: { turnId: "plat-turn" }, userText: "go" }, texts: ["go"] });
    return inner(url, init);
  };
}
// ---------------------------------------------------------------------------------------------------- stub bridge: a script answers
/** A response whose body the test feeds, ends or breaks. */
function controlled() {
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start(x) { c = x; } });
  return {
    res: new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    push: (t: string) => { try { c.enqueue(enc.encode(t)); } catch { /* the reader left */ } },
    end: () => { try { c.close(); } catch { /* closed */ } },
    fail: () => { try { c.error(new TypeError("network lost")); } catch { /* closed */ } },
  };
}
const fr = (seq: number | string | undefined, event: string, d: unknown) => `${seq !== undefined ? `id: ${seq}\n` : ""}event: ${event}\ndata: ${JSON.stringify(d)}\n\n`;
const TID = "t1";
const msg = (content: string) => ({ role: "assistant", content, model: "m" });
const STARTED = { turnId: TID, startedAt: "2026-12-01T10:00:00.000Z", mode: "code", project: null };

describe("live turn against a stub bridge", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let client: ClaudeCodeClient;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", claimingFetch(fetchMock));
    client = mk();
    client.save("s3cret");
    toCancel.length = 0;
  });
  const routePlatform = (url: string): Response | undefined => {
    if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
    return undefined;
  };

  // Spec: Background job runtime V3 Message.ExactlyOnce — a replayed tool_request is not run twice (T2-5).
  it("L5 a replayed tool_request is not run twice: the platform tool handler is called once", async () => {
    const post = controlled();
    let toolCalls = 0;
    let results = 0;
    const log = [fr(1, "turn_started", STARTED), fr(2, "start", { ok: true, turnId: TID }), fr(3, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }), fr(4, "message", msg("first"))];
    fetchMock.mockImplementation(async (url: string) => {
      const r = routePlatform(url);
      if (r) return r;
      if (url === `${STUB}/v1/turn`) return post.res;
      if (url === TOOL_URL) { toolCalls++; return json(200, { result: "{}" }); }
      if (url === `${STUB}/v1/tool-result`) { results++; return json(200, { ok: true }); }
      if (url.startsWith(`${STUB}/v1/turns/${TID}/events`)) {
        // A bridge that replays from the start whatever `after` says (a second tab asked after=0): the page must not run the tool again.
        return new Response(log.join("") + fr(5, "message", msg("second")) + fr(6, "turn_end", { code: 0, signal: null, reason: "finished" }), { status: 200 });
      }
      if (url === `${STUB}/v1/turn/cancel`) return json(200, { cancelled: true });
      throw new Error(`unexpected ${url}`);
    });
    const events: ClaudeCodeStreamEvent[] = [];
    const ac = new AbortController();
    const p = client.sendTurn(MSGS, { thread: "t", mode: "code", live: true, signal: ac.signal, onEvent: (e) => events.push(e) });
    log.forEach((f) => post.push(f));
    const reply = await within(p);
    expect(reply.content).toBe("first");
    await until(() => toolCalls === 1 && results === 1);
    const a = client.attachTurn(TID, { after: 0, thread: "t", onEvent: (e) => events.push(e) });
    await within(a.done);
    expect(toolCalls).toBe(1);
    expect(results).toBe(1);
    expect(of(events, "reply").map((e) => data(e).content)).toEqual(["second"]);
    expect(of(events, "tool_start")).toHaveLength(1);
    ac.abort();
  });

  // Spec: Background job runtime V3 — a frame without a valid id is never dropped by the seq rule (gap and keepalive have none).
  it("L5b only an integer id of 1 or more counts as a seq; anything else is no seq and is handled every time", async () => {
    const seen: string[] = [];
    const frames = fr("abc", "message", msg("a")) + fr("0", "message", msg("b")) + fr("-3", "message", msg("c")) + fr("2.5", "message", msg("d")) + fr(7, "message", msg("e")) + fr(7, "message", msg("e again")) + fr(8, "turn_end", { code: 0, signal: null, reason: "finished" });
    fetchMock.mockImplementation(async (url: string) => (url.startsWith(`${STUB}/v1/turns/${TID}/events`) ? new Response(frames, { status: 200 }) : (() => { throw new Error(`unexpected ${url}`); })()));
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e) => { if (e.event === "reply") seen.push(data(e).content as string); } });
    await within(a.done);
    // "abc", "0", "-3" and "2.5" carry no seq: each is handled and has no seq to report, so no `reply` for them (a reply needs its seq); 7 once.
    expect(seen).toEqual(["e"]);
  });

  // Spec: Background job runtime V3 — turn_gone on a 404 with the bridge's own text, and a default text when it sends none.
  it("L7 turn_gone on 404: the bridge's text; and 'This job ended: the bridge restarted.' when the body has none", async () => {
    fetchMock.mockImplementationOnce(async () => json(404, { error: "This job ended: the bridge restarted, or its events were already read.", code: "TurnGone" }));
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) }).done);
    expect(of(events, "turn_gone")).toEqual([{ event: "turn_gone", data: { turnId: TID, message: "This job ended: the bridge restarted, or its events were already read." } }]);
    fetchMock.mockImplementationOnce(async () => new Response("", { status: 404 }));
    const again: ClaudeCodeStreamEvent[] = [];
    await within(client.attachTurn("t2", { thread: "t", onEvent: (e) => again.push(e) }).done);
    expect(again).toEqual([{ event: "turn_gone", data: { turnId: "t2", message: "This job ended: the bridge restarted." } }]);
  });

  it("L7b against the real bridge: an unknown turn is turn_gone with the bridge's sentence", async () => {
    vi.unstubAllGlobals();
    const c = await boot();
    const events: ClaudeCodeStreamEvent[] = [];
    await within(c.attachTurn("0123456789abcdef", { thread: "t", onEvent: (e) => events.push(e) }).done);
    expect(of(events, "turn_gone")).toHaveLength(1);
    expect(data(of(events, "turn_gone")[0]!).message).toBe("This job ended: the bridge restarted, or its events were already read.");
  });

  // Spec: Background job runtime A12 — backoff 1, 2, 4 s ... and a reset after a frame; nudge() skips the wait.
  it("L8b re-attach waits 1, 2, 4 s, nudge() skips the wait, the wait is 1 s again after a frame (fake timers)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const urls: string[] = [];
    const attempts: Array<() => Response> = [];
    fetchMock.mockImplementation(async (url: string) => {
      urls.push(url);
      const next = attempts.shift();
      if (!next) throw new Error("no more scripted answers");
      return next();
    });
    const lost = () => { throw new TypeError("network lost"); };
    // The frames are read, then the next read fails: a network that drops after delivering them.
    const streamThenBreak = (frames: string) => () => {
      let n = 0;
      return new Response(new ReadableStream<Uint8Array>({ pull(c) { if (n++ === 0) c.enqueue(new TextEncoder().encode(frames)); else c.error(new TypeError("network lost")); } }), { status: 200 });
    };
    attempts.push(streamThenBreak(fr(1, "turn_started", STARTED) + fr(2, "message", msg("one"))), lost, lost, streamThenBreak(fr(3, "message", msg("two"))), streamThenBreak(fr(4, "message", msg("three"))), () => new Response(fr(5, "turn_end", { code: 0, signal: null, reason: "finished" }), { status: 200 }));
    const events: ClaudeCodeStreamEvent[] = [];
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) });
    const count = () => urls.length;
    await vi.advanceTimersByTimeAsync(0);
    expect(count()).toBe(1); // the first attach is at once
    expect(of(events, "link").map((e) => data(e).state)).toEqual(["attached", "reconnecting"]);
    await vi.advanceTimersByTimeAsync(999);
    expect(count()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(count()).toBe(2); // 1 s: failed
    await vi.advanceTimersByTimeAsync(1999);
    expect(count()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(count()).toBe(3); // +2 s: failed
    await vi.advanceTimersByTimeAsync(3000); // inside the 4 s wait
    expect(count()).toBe(3);
    a.nudge(); // the page became visible: do not wait the rest of it
    await vi.advanceTimersByTimeAsync(0);
    expect(count()).toBe(4);
    expect(urls[3]).toContain("after=2"); // after the newest seq it handled, not +1
    // A frame arrived on attempt 4, so the wait before the next one is 1 s again (not 8 s).
    await vi.advanceTimersByTimeAsync(999);
    expect(count()).toBe(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(count()).toBe(5);
    expect(urls[4]).toContain("after=3");
    await vi.advanceTimersByTimeAsync(1000);
    expect(count()).toBe(6);
    expect(urls[5]).toContain("after=4");
    await within(a.done);
    expect(of(events, "reply").map((e) => data(e).content)).toEqual(["one", "two", "three"]);
    expect(of(events, "turn_end")).toHaveLength(1);
  });

  // Spec: Background job runtime V3 — a frame whose handling failed is not marked handled, so the re-attach brings it again.
  it("L8c a frame whose handler threw is delivered again after the re-attach (lastSeq is set after handling)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const post = controlled();
    const urls: string[] = [];
    let thrown = false;
    const delivered: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      const r = routePlatform(url);
      if (r) return r;
      if (url === `${STUB}/v1/turn`) return post.res;
      if (url.startsWith(`${STUB}/v1/turns/${TID}/events`)) {
        urls.push(url);
        return new Response(fr(4, "message", msg("two")) + fr(5, "turn_end", { code: 0, signal: null, reason: "finished" }), { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    });
    const p = client.sendTurn(MSGS, {
      thread: "t", mode: "code", live: true,
      onEvent: (e) => {
        if (e.event !== "reply") return;
        if (!thrown) { thrown = true; throw new Error("the app's handler failed once"); }
        delivered.push(data(e).content as string);
      },
    });
    post.push(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("one")));
    expect((await p).content).toBe("one");
    post.fail();
    await vi.advanceTimersByTimeAsync(1000); // re-attach after=3: "two" arrives, the handler throws, the stream is dropped
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("after=3");
    await vi.advanceTimersByTimeAsync(1000);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("after=3"); // "two" was not marked handled
    await vi.advanceTimersByTimeAsync(0);
    expect(delivered).toEqual(["two"]);
  });

  // Spec: Step 1 (automatic local commit) 4(a) + Background job runtime V3 Message.ExactlyOnce — the bridge sends git_saved / git_error BEFORE turn_end, so a page that finishes at turn_end has both.
  it("L12 git_saved and git_error arrive before turn_end, once each, in the order the bridge sent them", async () => {
    const C = "a".repeat(40);
    const frames =
      fr(1, "turn_started", STARTED) + fr(2, "message", msg("done")) +
      fr(3, "git_saved", { commit: C, files: ["a.txt"], skipped: [], pushed: "no-link" }) +
      fr(4, "git_error", { reason: "A stale .git/index.lock stops git; nothing was saved." }) +
      fr(5, "turn_end", { code: 0, signal: null, reason: "finished" });
    fetchMock.mockImplementation(async (url: string) => (url.startsWith(`${STUB}/v1/turns/${TID}/events`) ? new Response(frames, { status: 200 }) : (() => { throw new Error(`unexpected ${url}`); })()));
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) }).done);
    const names = events.map((e) => e.event).filter((n) => ["reply", "git_saved", "git_error", "turn_end"].includes(n));
    expect(names).toEqual(["reply", "git_saved", "git_error", "turn_end"]);
    expect(data(of(events, "git_saved")[0]!)).toEqual({ commit: C, files: ["a.txt"], skipped: [], pushed: "no-link" });
    expect(of(events, "turn_end")).toHaveLength(1);
  });

  // Spec: Step 1 4(a) + V3 Message.ExactlyOnce — the stream drops after the message and before the git event; the page attaches again (after = the newest seq it handled) and gets git_saved once
  // from the bridge's kept log, then turn_end. A bridge that replays from the start (a second tab) does not make it a second git_saved.
  it("L12b the stream drops before git_saved: the re-attach brings git_saved exactly once, before turn_end, even when the bridge replays from the start", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const C = "b".repeat(40);
    const urls: string[] = [];
    const first = fr(1, "turn_started", STARTED) + fr(2, "message", msg("done"));
    const rest = fr(3, "git_saved", { commit: C, files: ["a.txt"], skipped: [], pushed: "no-link" }) + fr(4, "turn_end", { code: 0, signal: null, reason: "finished" });
    const attempts: Array<() => Response> = [
      () => { let n = 0; return new Response(new ReadableStream<Uint8Array>({ pull(c) { if (n++ === 0) c.enqueue(new TextEncoder().encode(first)); else c.error(new TypeError("network lost")); } }), { status: 200 }); },
      () => new Response(first + rest, { status: 200 }), // replays from the start whatever `after` says
    ];
    fetchMock.mockImplementation(async (url: string) => {
      urls.push(url);
      const next = attempts.shift();
      if (!next) throw new Error("no more scripted answers");
      return next();
    });
    const events: ClaudeCodeStreamEvent[] = [];
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) });
    await vi.advanceTimersByTimeAsync(1000); // the wait before the re-attach
    await within(a.done);
    expect(urls[1]).toContain("after=2");
    expect(of(events, "git_saved")).toHaveLength(1);
    expect(of(events, "reply")).toHaveLength(1);
    expect(events.map((e) => e.event).filter((n) => ["git_saved", "turn_end"].includes(n))).toEqual(["git_saved", "turn_end"]);
  });

  // Spec: Background job runtime V3 — a malformed bg_status / bg_died / turn_end is dropped, never thrown, and the turn goes on.
  it("L11 malformed bg_status, bg_died and turn_end frames are dropped, not thrown; the turn goes on to its real end", async () => {
    const tasks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, description: "d" }));
    const bad = [
      fr(1, "bg_status", { running: -1, tasks: [] }),
      fr(2, "bg_status", { running: 1, tasks: "no" }),
      fr(3, "bg_status", { running: 51, tasks: tasks(51) }),
      fr(4, "bg_status", { running: 1, tasks: [{ id: "a", description: "x".repeat(401) }] }),
      fr(5, "bg_status", { running: 1, tasks: [{ id: 5, description: "d" }] }),
      fr(6, "bg_died", { reason: "" }),
      fr(7, "bg_died", { reason: "x".repeat(401) }),
      fr(8, "bg_died", { taskId: 5, reason: "r" }),
      fr(9, "turn_end", { code: "x", signal: null, reason: "finished" }),
      fr(10, "turn_end", { code: 0, signal: 9, reason: "finished" }),
      fr(11, "turn_end", { code: 0, signal: null }),
      fr(undefined, "gap", { dropped: "many" }),
    ].join("");
    const good = [
      fr(12, "bg_status", { running: 1, tasks: [{ id: "a", description: "Run timed sleeps" }] }),
      fr(13, "bg_died", { taskId: "a", description: "Run timed sleeps", reason: "Claude Code was stopped by signal SIGKILL while background work was running." }),
      fr(undefined, "gap", { dropped: 3 }),
      fr(14, "turn_end", { code: null, signal: "SIGKILL", reason: "killed by signal SIGKILL" }),
    ].join("");
    fetchMock.mockImplementation(async (url: string) => new Response(bad + good, { status: 200 }));
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) }).done);
    expect(events.filter((e) => e.event !== "link")).toEqual([
      { event: "bg_status", data: { turnId: TID, running: 1, tasks: [{ id: "a", description: "Run timed sleeps" }] } },
      { event: "bg_died", data: { turnId: TID, taskId: "a", description: "Run timed sleeps", reason: "Claude Code was stopped by signal SIGKILL while background work was running." } },
      { event: "gap", data: { turnId: TID, dropped: 3 } },
      { event: "turn_end", data: { turnId: TID, code: null, signal: "SIGKILL", reason: "killed by signal SIGKILL" } },
    ]);
  });

  // BR3 (client 0.4.9): a bg_died of a task that was stopped (not crashed) carries stopped: true to the page; anything else on that field is dropped.
  it("L11S bg_died passes stopped:true on, and only the value true", async () => {
    const body = [
      fr(1, "bg_died", { taskId: "a", reason: "The background task was stopped.", stopped: true }),
      fr(2, "bg_died", { taskId: "b", reason: 'The background task ended with status "failed".' }),
      fr(3, "bg_died", { taskId: "c", reason: "r", stopped: "yes" }),
      fr(4, "bg_died", { taskId: "d", reason: "r", stopped: false }),
      fr(5, "turn_end", { code: null, signal: "SIGKILL", reason: "killed by signal SIGKILL" }),
    ].join("");
    fetchMock.mockImplementation(async () => new Response(body, { status: 200 }));
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) }).done);
    expect(events.filter((e) => e.event === "bg_died")).toEqual([
      { event: "bg_died", data: { turnId: TID, taskId: "a", reason: "The background task was stopped.", stopped: true } },
      { event: "bg_died", data: { turnId: TID, taskId: "b", reason: 'The background task ended with status "failed".' } },
      { event: "bg_died", data: { turnId: TID, taskId: "c", reason: "r" } },
      { event: "bg_died", data: { turnId: TID, taskId: "d", reason: "r" } },
    ]);
  });

  it("L9c sendInput: ending, too many waiting (429 throws), a forgotten pairing (401) and the request itself", async () => {
    const seen: { url: string; body: string }[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      seen.push({ url, body: String(init.body) });
      const text = JSON.parse(String(init.body)).text as string;
      if (text === "end") return json(409, { error: "This turn is being stopped.", code: "TurnEnding" });
      if (text === "many") return json(429, { error: "Too many messages are waiting for this job." });
      if (text === "forgot") return json(401, { error: "Pair first." });
      return json(202, { ok: true });
    });
    expect(await client.sendInput(TID, "end")).toEqual({ status: "ending", message: "This turn is being stopped." });
    await expect(client.sendInput(TID, "many")).rejects.toMatchObject({ status: 429, message: "Too many messages are waiting for this job." });
    await expect(client.sendInput(TID, "forgot")).rejects.toMatchObject({ status: 401 });
    expect(client.load()).toBeNull(); // the old secret is dropped
    client.save("s3cret");
    expect(await client.sendInput(TID, "hi")).toEqual({ status: "sent" });
    expect(seen.at(-1)!.url).toBe(`${STUB}/v1/turns/${TID}/input`);
    expect(JSON.parse(seen.at(-1)!.body)).toEqual({ text: "hi", platformTurnId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
  });

  // Spec: Background job runtime V2 Job.Survival — a message of the person is a new person turn for GilbPlatform (its 600 rounds count per turnId): each sendInput names a fresh platformTurnId in the platform's pattern.
  it("L9d sendInput names a fresh platformTurnId (the platform's pattern) with every message, and never one that was used", async () => {
    const bodies: Record<string, unknown>[] = [];
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return json(202, { ok: true });
    });
    client.save("s3cret");
    for (let i = 0; i < 5; i++) expect(await client.sendInput(TID, `m${i}`)).toEqual({ status: "sent" });
    const ids = bodies.map((b) => b.platformTurnId as string);
    expect(ids.every((x) => /^[A-Za-z0-9_-]{8,64}$/.test(x))).toBe(true);
    expect(new Set(ids).size).toBe(5);
    expect(bodies.map((b) => b.text)).toEqual(["m0", "m1", "m2", "m3", "m4"]); // the text is unchanged
  });

  // Spec: Background job runtime A13/B1 — live is for the person's own code turn only.
  it("L10 live with mode chat throws 400 before any request", async () => {
    await expect(client.sendTurn(MSGS, { thread: "t", live: true })).rejects.toMatchObject({ status: 400, message: "live is only for code turns." });
    await expect(client.sendTurn(MSGS, { thread: "t", mode: "chat", live: true })).rejects.toBeInstanceOf(ClaudeCodeBridgeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Spec: Background job runtime — an old (non-live) code turn is unchanged: no `live` key, no turnId on the reply.
  it("L12 a code turn without `live` sends no live key and its reply has no turnId or live", async () => {
    let body: Record<string, unknown> = {};
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const r = routePlatform(url);
      if (r) return r;
      if (url === `${STUB}/v1/turn`) {
        body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(fr(undefined, "turn_started", STARTED) + fr(undefined, "message", msg("done")), { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    });
    const reply = await client.sendTurn(MSGS, { thread: "t", mode: "code" });
    expect("live" in body).toBe(false);
    expect(reply).not.toHaveProperty("turnId");
    expect(reply).not.toHaveProperty("live");
    const chat = await client.sendTurn(MSGS, { thread: "t" });
    expect("live" in body).toBe(false);
    expect(chat.content).toBe("done");
  });

  // Spec: Background job runtime A9 — Disconnect also stops a live turn on the bridge.
  it("L6c Disconnect on a live turn asks the bridge to cancel it", async () => {
    const post = controlled();
    let cancelled = "";
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const r = routePlatform(url);
      if (r) return r;
      if (url === `${STUB}/v1/turn`) return post.res;
      if (url === `${STUB}/v1/turn/cancel`) { cancelled = String(init.body); return json(200, { cancelled: true }); }
      if (url === `${STUB}/v1/unpair`) return json(200, { ok: true });
      throw new Error(`unexpected ${url}`);
    });
    const p = client.sendTurn(MSGS, { thread: "t", mode: "code", live: true });
    post.push(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("one")));
    await within(p);
    client.disconnect();
    await until(() => cancelled !== "");
    expect(JSON.parse(cancelled)).toEqual({ turnId: TID });
  });
});

// ---------------------------------------------------------------------------------------------------- Batch A3
describe("Batch A3: Stop before the first frame, one turn_end, an older bridge", () => {
  // Spec: Background job runtime — A9 Stop: a page that stops before it has read `turn_started` cannot name the turn, so it names its clientRef.
  it("A3-5 aborting a live sendTurn before any frame arrived stops the job on the bridge (by clientRef): not listed after, group gone", async () => {
    const c = await boot({ FAKE_STREAM_FIRST: "bg" });
    holdHead = true;
    const ac = new AbortController();
    const p = c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, signal: ac.signal }).then(() => "answered", (e: unknown) => e);
    await until(() => rows("run").length === 1); // the bridge started the job; the page has read nothing
    const pid = rows("run")[0]!.pid as number;
    expect(alive(pid)).toBe(true);
    ac.abort();
    expect(await within(p)).toMatchObject({ status: 499 });
    const cancel = await until(() => calls.find((x) => x.url.endsWith("/v1/turn/cancel")));
    const post = JSON.parse(calls.find((x) => x.method === "POST" && x.url.endsWith("/v1/turn"))!.body) as { clientRef: string };
    expect(post.clientRef).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(JSON.parse(cancel.body)).toEqual({ clientRef: post.clientRef });
    await until(async () => (await turnsOnBridge(c)).length === 0);
    await until(() => !alive(pid));
  });

  // Spec: Background job runtime — A3 `turn_end` closes a turn; the page gets exactly one.
  it("A3-7 an error frame and the bridge's own turn_end after it: onEvent gets exactly one turn_end", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", claimingFetch(fetchMock));
    const client = mk();
    client.save("s3cret");
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
      if (url === `${STUB}/v1/turn`) return new Response(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("one")) + fr(4, "error", { message: "The bridge failed: boom" }) + fr(5, "turn_end", { code: null, signal: null, reason: "error" }), { status: 200 });
      throw new Error(`unexpected ${url}`);
    });
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    await until(() => of(events, "turn_end").length > 0);
    await sleep(150);
    expect(of(events, "turn_end")).toEqual([{ event: "turn_end", data: { turnId: TID, code: null, signal: null, reason: "error" } }]);
  });

  it("A3-7b an old-style end (error, no turn_end): the client makes one, and a real one that comes later is dropped", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", claimingFetch(fetchMock));
    const client = mk();
    client.save("s3cret");
    let reattach = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
      if (url === `${STUB}/v1/turn`) return new Response(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("one")) + fr(4, "error", { message: "boom" }), { status: 200 });
      if (url.includes("/events?")) { reattach += 1; return new Response("", { status: 200 }); }
      throw new Error(`unexpected ${url}`);
    });
    const events: ClaudeCodeStreamEvent[] = [];
    await within(client.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    await until(() => of(events, "turn_end").length > 0);
    await sleep(150);
    expect(of(events, "turn_end")).toEqual([{ event: "turn_end", data: { turnId: TID, code: null, signal: null, reason: "boom" } }]);
    expect(reattach).toBe(0);
    // A real turn_end handled by the same session after the client's own is dropped: attach to a stream that has both orders.
    const again: ClaudeCodeStreamEvent[] = [];
    fetchMock.mockImplementation(async () => new Response(fr(10, "error", { message: "x" }) + fr(11, "turn_end", { code: 0, signal: null, reason: "finished" }) + fr(12, "turn_end", { code: 0, signal: null, reason: "finished" }), { status: 200 }));
    await within(client.attachTurn("t9", { thread: "t", onEvent: (e) => again.push(e) }).done);
    expect(of(again, "turn_end")).toHaveLength(1);
  });

  // Spec: Background job runtime — an older bridge (0.5.2) ignores `live: true` and runs a one-shot turn: no `id:` lines, no /events route.
  it("A3-10 a live sendTurn against a bridge whose frames carry no ids behaves as a non-live turn: reply, no re-attach, no link / turn_gone / turn_end", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", claimingFetch(fetchMock));
    const client = mk();
    client.save("s3cret");
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
      if (url === `${STUB}/v1/turn`) return new Response(fr(undefined, "turn_started", STARTED) + fr(undefined, "start", { ok: true, turnId: TID }) + fr(undefined, "message", msg("done")), { status: 200 });
      if (url.includes("/events")) return json(404, { error: "no such route" });
      throw new Error(`unexpected ${url}`);
    });
    const events: ClaudeCodeStreamEvent[] = [];
    const reply = await within(client.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) }));
    expect(reply.content).toBe("done");
    expect(reply).not.toHaveProperty("live");
    expect(reply).not.toHaveProperty("turnId");
    await sleep(1500); // longer than the first re-attach wait (1 s): a re-attach would have been made by now
    expect(fetchMock.mock.calls.filter((x) => String(x[0]).includes("/events"))).toHaveLength(0);
    expect(fetchMock.mock.calls.filter((x) => String(x[0]).endsWith("/v1/turn/cancel"))).toHaveLength(0);
    for (const n of ["turn_gone", "link", "turn_end", "reply"]) expect(of(events, n)).toEqual([]);
  });

  it("A3-10b the same older bridge answering with an error frame: sendTurn rejects with its text, no re-attach", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", claimingFetch(fetchMock));
    const client = mk();
    client.save("s3cret");
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
      if (url === `${STUB}/v1/turn`) return new Response(fr(undefined, "turn_started", STARTED) + fr(undefined, "error", { message: "Claude Code could not answer." }), { status: 200 });
      throw new Error(`unexpected ${url}`);
    });
    await expect(within(client.sendTurn(MSGS, { thread: "t", mode: "code", live: true }))).rejects.toMatchObject({ status: 502, message: "Claude Code could not answer." });
    expect(fetchMock.mock.calls.filter((x) => String(x[0]).includes("/events"))).toHaveLength(0);
  });

  // Spec: Background job runtime — the page asks for a live turn only when the bridge says it can run one.
  it("A3-11 bridgeInfo().liveTurns is true only when the hello says so", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = mk();
    const hello = (extra: Record<string, unknown>) => json(200, { bridge: "gilb-claude-code-bridge", build: "b", codeTurns: true, workspace: true, codeMode: "full", access: "folder", ...extra });
    fetchMock.mockImplementationOnce(async () => hello({ liveTurns: true }));
    expect((await client.bridgeInfo()).liveTurns).toBe(true);
    fetchMock.mockImplementationOnce(async () => hello({}));
    expect(await client.bridgeInfo()).not.toHaveProperty("liveTurns");
    fetchMock.mockImplementationOnce(async () => hello({ liveTurns: "yes" }));
    expect(await client.bridgeInfo()).not.toHaveProperty("liveTurns");
    // Against the real bridge of this worktree.
    const c = await boot();
    expect((await c.bridgeInfo()).liveTurns).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------- Batch LC1: a live job's reply keeps its "tool rounds used up" mark
/**
 * MOCK, every test: a stub bridge scripts the frames. A GilbApp code chat continues by itself when a reply says `budgetSpent: true`. Since bridge 0.5.4 every code
 * turn in a folder is live, and the live paths used to drop the mark. The platform's own refusal is a mark that is used up by ONE reply; a mark on the frame itself is
 * the truth for that reply only (the bridge clears its flag when it takes the person's next message).
 */
describe("Batch LC1: live replies carry the budgetSpent mark", () => {
  const REFUSED = { result: JSON.stringify({ error: "this turn has used all its tool rounds" }) };
  const ID2 = "t2";
  let fetchMock: ReturnType<typeof vi.fn>;
  let client: ClaudeCodeClient;
  let toolAnswers: (Response | Promise<Response>)[];
  let store: Storage;
  let claimQueue: string[];
  let turnBodies: string[];
  let inputBodies: string[];
  let toolHits: number;
  let results: number;
  let inputAnswer: () => Response;
  let posts: ReturnType<typeof controlled>[];
  let events: ClaudeCodeStreamEvent[];
  const attachStream = controlled; // the same stand-in: a stream the test feeds
  let attachBody: ReturnType<typeof controlled>;
  const head = (id: string) => [fr(1, "turn_started", { ...STARTED, turnId: id }), fr(2, "start", { ok: true, turnId: id })];
  const hasKey = (e: ClaudeCodeStreamEvent) => Object.prototype.hasOwnProperty.call(data(e), "budgetSpent");

  beforeEach(() => {
    toolAnswers = [];
    store = memoryStorage();
    claimQueue = [];
    turnBodies = [];
    inputBodies = [];
    toolHits = 0;
    results = 0;
    posts = [];
    events = [];
    inputAnswer = () => json(202, { ok: true });
    attachBody = attachStream();
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
      if (url === `${STUB}/v1/turn`) {
        turnBodies.push(String(init?.body ?? ""));
        const p = posts.shift();
        if (!p) throw new Error("no more scripted turns");
        return p.res;
      }
      if (url === TOOL_URL) { toolHits++; return toolAnswers.shift() ?? json(200, { result: "{}" }); }
      if (url === `${STUB}/v1/tool-result`) { results++; return json(200, { ok: true }); }
      if (url === `${STUB}/v1/turn/cancel`) return json(200, { cancelled: true });
      if (url.startsWith(`${STUB}/v1/turns/${TID}/input`)) { inputBodies.push(String(init?.body ?? "")); return inputAnswer(); }
      if (url.startsWith(`${STUB}/v1/turns/${TID}/events`)) return attachBody.res;
      throw new Error(`unexpected ${url}`);
    });
    // A claim answers with the platform turn id the test queued (the call's own turn id), else the usual one.
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === `${STUB}/v1/tool-claim` && claimQueue.length > 0) return json(200, { toolContext: { principal: PRINCIPAL, fields: { turnId: claimQueue.shift() }, userText: "go" }, texts: ["go"] });
      return claimingFetch(fetchMock)(url, init);
    });
    client = mk({ storage: store });
    client.save("s3cret");
    toCancel.length = 0;
  });

  const startLive = (post: ReturnType<typeof controlled>, thread = "t") => {
    posts.push(post);
    return client.sendTurn(MSGS, { thread, mode: "code", live: true, onEvent: (e) => events.push(e) });
  };
  const replies = () => of(events, "reply");

  it("B1 the first message frame says budgetSpent: the resolved reply has it, with live and turnId", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", { ...msg("first"), budgetSpent: true })].forEach(post.push);
    const reply = await within(p);
    expect(reply).toMatchObject({ content: "first", budgetSpent: true, live: true, turnId: TID });
  });

  it("B2 a platform refusal, then a message frame without the mark: the first reply has it, the next reply event has no key", async () => {
    const post = controlled();
    toolAnswers.push(json(200, REFUSED));
    const p = startLive(post);
    [...head(TID), fr(3, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" })].forEach(post.push);
    await until(() => results === 1);
    post.push(fr(4, "message", msg("first")));
    const reply = await within(p);
    expect(reply).toMatchObject({ content: "first", budgetSpent: true, live: true });
    post.push(fr(5, "message", msg("second")));
    await until(() => replies().length === 1);
    expect(hasKey(replies()[0]!)).toBe(false);
  });

  it("B3 a refusal between the first and the second message marks the second reply only", async () => {
    const post = controlled();
    toolAnswers.push(json(200, REFUSED));
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
    await until(() => results === 1);
    post.push(fr(5, "message", msg("second")) + fr(6, "message", msg("third")));
    await until(() => replies().length === 2);
    expect(data(replies()[0]!)).toMatchObject({ content: "second", budgetSpent: true });
    expect(hasKey(replies()[1]!)).toBe(false);
  });

  it("B4 attachTurn: a claimed call the platform refuses marks the next reply event, not the one after", async () => {
    toolAnswers.push(json(200, REFUSED));
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) });
    // An attaching page runs a call only when the bridge says the job's tool context is this principal's.
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PRINCIPAL)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    attachBody.push(fr(undefined, "tool_principal", { principalHash: hash }) + fr(1, "turn_started", STARTED) + fr(2, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
    await until(() => results === 1);
    attachBody.push(fr(3, "message", msg("one")) + fr(4, "message", msg("two")));
    await until(() => replies().length === 2);
    expect(data(replies()[0]!)).toMatchObject({ content: "one", budgetSpent: true });
    expect(hasKey(replies()[1]!)).toBe(false);
    attachBody.push(fr(5, "turn_end", { code: 0, signal: null, reason: "finished" }));
    attachBody.end();
    await within(a.done);
  });

  // WHY: the bridge counts again from 0 at the 202, so a refusal from before the message must not mark the answer to it. A 409 took nothing, so the refusal still stands.
  for (const [name, answer, marked] of [
    ["202 clears the refusal", () => json(202, { ok: true }), false],
    ["409 TurnEnding clears nothing", () => json(409, { error: "ending", code: "TurnEnding" }), true],
  ] as const) {
    it(`B5 sendInput: ${name}`, async () => {
      const post = controlled();
      toolAnswers.push(json(200, REFUSED));
      const p = startLive(post);
      [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
      await within(p);
      post.push(fr(4, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
      await until(() => results === 1);
      inputAnswer = answer;
      await client.sendInput(TID, "go on");
      post.push(fr(5, "message", msg("second")));
      await until(() => replies().length === 1);
      expect(hasKey(replies()[0]!)).toBe(marked);
    });
  }

  it("B6 a hand-off's inner platform call is refused: the person's next reply has the mark", async () => {
    const post = controlled();
    const nested = controlled();
    posts.push(post, nested); // the first POST /v1/turn is the person's turn, the second the hand-off's nested turn
    toolAnswers.push(json(200, { result: "", hop: { id: "h1", system: "s", task: "t", tools: [], answer: {}, role: "r" } }), json(200, REFUSED));
    const p = client.sendTurn(MSGS, { thread: "t", mode: "code", live: true, onEvent: (e) => events.push(e) });
    [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "tool_request", { id: "c1", name: "ask_role", arguments: "{}" }));
    await until(() => posts.length === 0 && fetchMock.mock.calls.filter((x) => x[0] === `${STUB}/v1/turn`).length === 2);
    nested.push(fr(undefined, "start", { turnId: "n1" }) + fr(undefined, "tool_request", { id: "n-c1", name: "list_vaults", arguments: "{}" }));
    await until(() => results >= 1);
    nested.push(fr(undefined, "message", msg("inner done")));
    nested.end();
    await until(() => results === 2);
    post.push(fr(5, "message", msg("second")));
    await until(() => replies().length === 1);
    expect(data(replies()[0]!)).toMatchObject({ content: "second", budgetSpent: true });
  });

  it("B7 two live jobs in one client: the refusal in job 1 does not mark job 2's reply", async () => {
    const one = controlled();
    const two = controlled();
    toolAnswers.push(json(200, REFUSED));
    const p1 = startLive(one, "t1");
    [...head(TID), fr(3, "message", msg("one first"))].forEach(one.push);
    await within(p1);
    const p2 = startLive(two, "t2");
    [...head(ID2), fr(3, "message", msg("two first"))].forEach(two.push);
    const r2 = await within(p2);
    expect(r2.turnId).toBe(ID2);
    one.push(fr(4, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
    await until(() => results === 1);
    two.push(fr(4, "message", msg("two second")));
    await until(() => replies().some((e) => data(e).turnId === ID2));
    expect(hasKey(replies().find((e) => data(e).turnId === ID2)!)).toBe(false);
    one.push(fr(5, "message", msg("one second")));
    await until(() => replies().some((e) => data(e).turnId === TID));
    expect(data(replies().find((e) => data(e).turnId === TID)!)).toMatchObject({ budgetSpent: true });
  });

  it("B8 a budget_spent event alone does not mark a later live reply", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first")), fr(4, "budget_spent", {}), fr(5, "message", msg("second"))].forEach(post.push);
    await within(p);
    await until(() => replies().length === 1);
    expect(hasKey(replies()[0]!)).toBe(false);
  });

  it("B9 no refusal and no mark: no budgetSpent key at all, on the first and the later reply", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first")), fr(4, "message", msg("second"))].forEach(post.push);
    const first = await within(p);
    expect(Object.prototype.hasOwnProperty.call(first, "budgetSpent")).toBe(false);
    await until(() => replies().length === 1);
    expect(hasKey(replies()[0]!)).toBe(false);
  });

  // ---- LC3 part A: holes of the first batch
  it("A1 a later reply whose own frame says budgetSpent is marked, the next frame without it is not (sendTurn)", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "message", { ...msg("second"), budgetSpent: true }) + fr(5, "message", msg("third")));
    await until(() => replies().length === 2);
    expect(data(replies()[0]!)).toMatchObject({ content: "second", budgetSpent: true });
    expect(hasKey(replies()[1]!)).toBe(false);
  });

  it("A1b the same for attachTurn", async () => {
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e) => events.push(e) });
    attachBody.push(fr(1, "turn_started", STARTED) + fr(2, "message", { ...msg("one"), budgetSpent: true }) + fr(3, "message", msg("two")));
    await until(() => replies().length === 2);
    expect(data(replies()[0]!)).toMatchObject({ content: "one", budgetSpent: true });
    expect(hasKey(replies()[1]!)).toBe(false);
    attachBody.push(fr(4, "turn_end", { code: 0, signal: null, reason: "finished" }));
    attachBody.end();
    await within(a.done);
  });

  it("A2 a refusal and the frame's own mark on one reply: the next reply has no key (the refusal is used up)", async () => {
    const post = controlled();
    toolAnswers.push(json(200, REFUSED));
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
    await until(() => results === 1);
    post.push(fr(5, "message", { ...msg("second"), budgetSpent: true }) + fr(6, "message", msg("third")));
    await until(() => replies().length === 2);
    expect(data(replies()[0]!)).toMatchObject({ content: "second", budgetSpent: true });
    expect(hasKey(replies()[1]!)).toBe(false);
  });

  it("A3 a call made before the new message, refused only after the 202, does not mark the answer to the new message; a call of the new turn id does", async () => {
    const post = controlled();
    let release!: (r: Response) => void;
    toolAnswers.push(new Promise<Response>((r) => { release = r; }));
    claimQueue.push("old-turn");
    const p = startLive(post);
    [...head(TID), fr(3, "message", msg("first"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }));
    await until(() => toolHits === 1);
    await client.sendInput(TID, "go on");
    const newId = (JSON.parse(inputBodies[0]!) as { platformTurnId: string }).platformTurnId;
    release(json(200, REFUSED));
    await until(() => results === 1);
    post.push(fr(5, "message", msg("second")));
    await until(() => replies().length === 1);
    expect(hasKey(replies()[0]!)).toBe(false);
    // A refusal of a call that carries the new platform turn id is a real one.
    toolAnswers.push(json(200, REFUSED));
    claimQueue.push(newId);
    post.push(fr(6, "tool_request", { id: "c2", name: "list_vaults", arguments: "{}" }));
    await until(() => results === 2);
    post.push(fr(7, "message", msg("third")));
    await until(() => replies().length === 2);
    expect(data(replies()[1]!)).toMatchObject({ content: "third", budgetSpent: true });
  });

  // ---- LC3 part B: the stored session follows the live job
  const KEY = `gilb.claude-code-session.${PRINCIPAL}.mode-code/t`;
  const entry = () => JSON.parse(store.getItem(KEY) ?? "null") as { sessionId?: string; covers?: number; turnId?: string; seq?: number } | null;
  const sm = (content: string, sessionId = "S1") => ({ ...msg(content), sessionId });
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i === n - 1 ? ("user" as const) : ("assistant" as const), content: `m${i}` }));
  const nextTurnSession = async (messages: number) => {
    const post = controlled();
    posts.push(post);
    const p = client.sendTurn(rowsOf(messages), { thread: "t", mode: "code", live: true, onEvent: () => undefined });
    [...head("t-next"), fr(3, "message", sm("x", "S9"))].forEach(post.push);
    await within(p);
    return (JSON.parse(turnBodies[turnBodies.length - 1]!) as { sessionId?: string }).sessionId;
  };

  it("S1 a live job with three replies: the next turn (5 messages) resumes the session", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1")), fr(4, "message", sm("2"))].forEach(post.push);
    await within(p);
    post.push(fr(5, "message", sm("3")));
    await until(() => replies().length === 2);
    expect(entry()).toMatchObject({ sessionId: "S1", covers: 4, turnId: TID, seq: 5 });
    expect(await nextTurnSession(5)).toBe("S1");
  });

  it("S2 a reply, a sendInput and a reply: the next turn (6 messages) resumes", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "message", sm("2")));
    await until(() => replies().length === 1);
    await client.sendInput(TID, "more");
    post.push(fr(5, "message", sm("3")));
    await until(() => replies().length === 2);
    expect(await nextTurnSession(6)).toBe("S1");
  });

  it("S3 the first and the second reply in one chunk: the count is right", async () => {
    const post = controlled();
    const p = startLive(post);
    post.push([...head(TID), fr(3, "message", sm("1")), fr(4, "message", sm("2")), fr(5, "message", sm("3"))].join(""));
    await within(p);
    await until(() => replies().length === 2);
    expect(entry()).toMatchObject({ covers: 4, seq: 5 });
  });

  it("S4 a reload: a new client on the same store replays seq 4 and 5, of which 4 was counted: the count is right", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1")), fr(4, "message", sm("2"))].forEach(post.push);
    await within(p);
    await until(() => replies().length === 1);
    expect(entry()).toMatchObject({ covers: 3, seq: 4 });
    const c2 = mk({ storage: store });
    c2.save("s3cret");
    const a = c2.attachTurn(TID, { after: 0, thread: "t", onEvent: () => undefined });
    attachBody.push(head(TID).join("") + fr(3, "message", sm("1")) + fr(4, "message", sm("2")) + fr(5, "message", sm("3")));
    await until(() => entry()?.seq === 5);
    expect(entry()).toMatchObject({ covers: 4, seq: 5 });
    attachBody.push(fr(6, "turn_end", { code: 0, signal: null, reason: "finished" }));
    attachBody.end();
    await within(a.done);
  });

  it("S5 sendInput 409 and a throw count nothing", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1"))].forEach(post.push);
    await within(p);
    inputAnswer = () => json(409, { error: "ending", code: "TurnEnding" });
    await client.sendInput(TID, "a");
    inputAnswer = () => { throw new TypeError("network lost"); };
    await expect(client.sendInput(TID, "b")).rejects.toThrow();
    expect(entry()).toMatchObject({ covers: 2 });
  });

  it("S6 an entry forgotten during the job stays forgotten (reply and sendInput)", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1"))].forEach(post.push);
    await within(p);
    store.removeItem(KEY);
    post.push(fr(4, "message", sm("2")));
    await until(() => replies().length === 1);
    await client.sendInput(TID, "more");
    expect(store.getItem(KEY)).toBeNull();
  });

  it("S7 a newer turn's entry is not changed by the old job's late frames or input", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1"))].forEach(post.push);
    await within(p);
    const newer = JSON.stringify({ sessionId: "NEW", covers: 9, turnId: "t9", seq: 1 });
    store.setItem(KEY, newer);
    post.push(fr(4, "message", sm("2", "S2")));
    await until(() => replies().length === 1);
    await client.sendInput(TID, "more");
    expect(store.getItem(KEY)).toBe(newer);
  });

  it("S8 a one-shot turn stores exactly what it stored before", async () => {
    const post = controlled();
    posts.push(post);
    const p = client.sendTurn(MSGS, { thread: "t", mode: "code", onEvent: () => undefined });
    post.push(fr(undefined, "start", { ok: true, turnId: "o1" }) + fr(undefined, "message", sm("done")));
    post.end();
    await within(p);
    expect(store.getItem(KEY)).toBe(JSON.stringify({ sessionId: "S1", covers: 2 }));
  });

  it("S9 an empty message frame counts nothing", async () => {
    const post = controlled();
    const p = startLive(post);
    [...head(TID), fr(3, "message", sm("1"))].forEach(post.push);
    await within(p);
    post.push(fr(4, "message", { ...msg("  "), sessionId: "S1" }));
    await sleep(150);
    expect(entry()).toMatchObject({ covers: 2, seq: 3 });
  });
});
