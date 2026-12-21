// @vitest-environment node
/**
 * Platform tool calls of a live job on the page side (Batch T1, 2026-12-02): they keep working after a reload, with two tabs, and for messages sent into the job.
 * Spec: Background job runtime — V2 Job.Survival (% of code jobs up to 10 h that end only by their own end or Stop; Goal 100 %, Tolerable 95 %): a reload or a second
 * tab must not end a job's platform calls. V3 Message.ExactlyOnce (messages lost or doubled per 100 re-attaches; Goal 0, Tolerable 0.5), read here as: a platform call is
 * run at most once. Faults F1-F4 and design D1-D10 of the batch brief (batch-T1.md).
 *
 * MOCK, every test: the REAL bridge built from this worktree (copied into node_modules, compared with cmp) over real HTTP, a stand-in CLI (fake-claude-stream.mjs,
 * which calls the turn's platform tools like the real CLI) and a STUB platform that records each request body. "A page that is gone" is a client whose every request to the
 * bridge fails from then on (its pageId is on the wire), which is what a closed tab does. The real CLI is not run.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createBridge } from "@kaigilb/gilbplatformcode-claude-code-bridge/bridge.mjs";
import { MAX_USER_TEXT, createClaudeCodeClient, jobUserText, type ClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const FAKE_DIR = path.dirname(createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-claude-code-bridge/fake-claude.mjs"));
const STREAM = path.join(FAKE_DIR, "fake-claude-stream.mjs");
const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const PRINCIPAL = "https://p.example/base";
// Bridge 0.5.11 names the call and the times inside the first sentence; its first words and its last two sentences are unchanged.
const isGone = (t: string | undefined) => typeof t === "string" && t.startsWith("The page that ran this call is gone") && t.endsWith("The call may or may not have run. Check the result on the platform before you repeat it.");
const MSGS = [{ role: "user" as const, content: "put it in vault X" }];
const TOOLS = [
  { name: "list_vaults", description: "list", inputSchema: { type: "object", properties: {} } },
  { name: "run_named_role", description: "hand off", inputSchema: { type: "object", properties: {} } },
];
const VAULTS = ["https://v.example/a", "https://v.example/b"];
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
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, clear: () => m.clear(), get length() { return m.size; } } as Storage;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const of = (events: ClaudeCodeStreamEvent[], name: string) => events.filter((e) => e.event === name);

let dir = "";
let bridge: { start(): Promise<number>; close(): Promise<void>; port: number; pairingCode: string } | undefined;
let logFile = "";
let ctlFile = "";
let secret = "";
const calls: { method: string; url: string; body: string }[] = [];
/** Every request body the stub platform got on the tool route. */
let platform: Record<string, unknown>[] = [];
/** How the stub platform answers a tool call: set per test. */
let platformImpl: (body: Record<string, unknown>) => Promise<Response> | Response = () => json(200, { result: JSON.stringify({ ok: true }) });
const breakers: (() => void)[] = [];
/** pageIds of pages that are gone: every request they make to the bridge fails. */
const deadPages = new Set<string>();
/** Faults on the way to the bridge: "req" loses the request, "ans" loses the answer (the bridge got the request), "bad" answers 200 with a body that is not JSON, a number answers that status without asking the bridge. */
type Fault = "req" | "ans" | "bad" | number;
let fault: ((url: string, body: string) => Fault | null) | null = null;
/** The first `times` requests whose URL ends with `end` get `kind`. */
const faultFirst = (end: string, kind: Fault, times: number) => {
  let n = 0;
  fault = (u) => (u.endsWith(end) && n++ < times ? kind : null);
};
const toCancel: ClaudeCodeClient[] = [];
const aborts: AbortController[] = [];

const rows = (event: string): Record<string, unknown>[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.event === event) : []);
const ctl = (cmd: unknown) => fs.appendFileSync(ctlFile, JSON.stringify(cmd) + "\n");
const cliResult = (ref: string) => rows("mcp-result").find((r) => r.ref === ref)?.reply as { content?: { text: string }[]; isError?: boolean } | undefined;
const cliText = (ref: string) => cliResult(ref)?.content?.[0]?.text;
/** The pageId a client put on its POST /v1/turn (the stream it started). */
const pageIdOfStart = () => JSON.parse(calls.find((x) => x.method === "POST" && x.url.endsWith("/v1/turn") && x.body.includes("pageId"))!.body).pageId as string;

/** Wraps a response body so the test can break it as a dropped network would. */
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

async function boot(env: Record<string, string> = {}, opts: Record<string, unknown> = {}, hello?: (real: Record<string, unknown>) => Record<string, unknown>): Promise<ClaudeCodeClient> {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "client-tools-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  logFile = path.join(dir, "claude.log");
  ctlFile = path.join(dir, "ctl");
  const full = { ...process.env, FAKE_CLAUDE_LOG: logFile, FAKE_STREAM_CTL: ctlFile, FAKE_STREAM_MANUAL: "1", ...env };
  bridge = createBridge({ port: 0, claudeBin: STREAM, allowedOrigins: ["https://app.example"], workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: 60_000, log: () => undefined, ...opts, env: full } as never) as typeof bridge;
  await bridge!.start();
  calls.length = 0;
  platform = [];
  platformImpl = () => json(200, { result: JSON.stringify({ ok: true }) });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({ method: init.method ?? "GET", url: u, body });
    if (u === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: TOOLS });
    if (u === TOOL_URL) {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      platform.push(parsed);
      return platformImpl(parsed);
    }
    // A page that is gone reaches nothing.
    for (const id of deadPages) if (u.includes(`page=${id}`) || body.includes(`"pageId":"${id}"`)) throw new TypeError("page is gone");
    if (u.endsWith("/v1/hello") && hello) {
      const real = (await (await realFetch(u, init)).json()) as Record<string, unknown>;
      return json(200, hello(real));
    }
    const f = fault ? fault(u, body) : null;
    if (f === "req") throw new TypeError("request lost");
    if (typeof f === "number") return json(f, { error: "injected" });
    const res = await realFetch(u, init);
    if (f === "ans") {
      await res.arrayBuffer().catch(() => undefined);
      throw new TypeError("answer lost");
    }
    if (f === "bad") {
      await res.arrayBuffer().catch(() => undefined);
      return new Response("<<not json>>", { status: 200, headers: { "content-type": "application/json" } });
    }
    return (init.method === "POST" && u.endsWith("/v1/turn")) || /\/events\?/.test(u) ? tap(res) : res;
  });
  const c = mk();
  await c.pair(bridge!.pairingCode);
  secret = c.load()!.secret;
  toCancel.push(c);
  return c;
}
/** What the pages' getAuthHeaders does (a test makes it throw to model a failure BEFORE a request is sent). */
let authImpl: (method: string, url: string) => Promise<Record<string, string>> = async () => ({});
function mk(principal = PRINCIPAL): ClaudeCodeClient {
  return createClaudeCodeClient({ principal, platformOrigin: PLATFORM, bridgeUrl: `http://127.0.0.1:${bridge!.port}`, getAuthHeaders: (m: string, u: string) => authImpl(m, u), storage: memoryStorage() });
}
/** Another page of the same person (a second tab, or the page after a reload): its own client object, the same pairing. */
function otherPage(principal = PRINCIPAL): ClaudeCodeClient {
  const c = mk(principal);
  c.save(secret);
  toCancel.push(c);
  return c;
}
/** A page that is not the client starts a live turn with a tool context (what the page that was reloaded did), and its stream closes at once. */
async function rawLiveTurn(o: { principal?: string; withContext?: boolean } = {}): Promise<string> {
  const ctlr = new AbortController();
  aborts.push(ctlr);
  const body = {
    system: "s", prompt: "put it in vault X", mode: "code", live: true, tools: TOOLS, pageId: "page-old-0000000000", clientRef: "c0123456789abcdef0123",
    ...(o.withContext === false ? {} : { toolContext: { principal: o.principal ?? PRINCIPAL, userText: "put it in vault X", fields: { turnId: "plat-turn-1", contentVaultIds: VAULTS, agent: "Agent.Coder" } } }),
  };
  const res = await realFetch(`http://127.0.0.1:${bridge!.port}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (!/turn_started[\s\S]*\n\n/.test(buf)) buf += dec.decode((await reader.read()).value ?? new Uint8Array());
  const turnId = /"turnId":"([0-9a-f]+)"/.exec(buf)![1]!;
  await until(() => rows("stdin").length >= 1);
  void reader.cancel().catch(() => undefined); // the page is gone
  return turnId;
}
const cliCall = (ref: string, tool = "list_vaults", args: unknown = {}) => ctl({ cmd: "mcp", ref, tool, arguments: args });
const attachFrom = (c: ClaudeCodeClient, turnId: string, events: ClaudeCodeStreamEvent[]) => {
  const ac = new AbortController();
  aborts.push(ac);
  return c.attachTurn(turnId, { thread: "t", after: 0, onEvent: (e) => events.push(e), signal: ac.signal });
};

afterEach(async () => {
  for (const a of aborts.splice(0)) a.abort();
  const mine = toCancel.splice(0);
  for (const c of mine) {
    try {
      for (const t of await c.listTurns()) await c.cancelTurn(t.turnId);
    } catch { /* the bridge is gone already */ }
  }
  for (const c of mine) c.disconnect(); // ends every try a client is still making, so none reaches the next test
  for (const b of breakers.splice(0)) b();
  deadPages.clear();
  fault = null;
  authImpl = async () => ({});
  vi.unstubAllGlobals();
  await bridge?.close();
  bridge = undefined;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** The page that starts a job: a live sendTurn; the stand-in CLI is told to answer, so the first reply resolves it. */
async function startJob(c: ClaudeCodeClient, extra: Record<string, unknown> = {}) {
  const events: ClaudeCodeStreamEvent[] = [];
  const p = c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, contentVaultIds: VAULTS, agent: "Agent.Coder", onEvent: (e: ClaudeCodeStreamEvent) => events.push(e), ...extra } as never);
  await until(() => rows("stdin").length >= 1);
  ctl({ cmd: "init" });
  ctl({ cmd: "result", text: "started" });
  const reply = await p;
  return { reply, events, turnId: reply.turnId as string };
}

describe("a call after a reload (F1, D6)", () => {
  // Spec: V2 Job.Survival — the page that re-attached runs the call as the person, with the context of the job.
  it("T1 a call after a reload runs once on the platform with the original vaults, agent and turn id, and the CLI gets the real answer", async () => {
    await boot();
    const id = await rawLiveTurn();
    const c = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(c, id, events);
    await until(() => of(events, "link").length > 0);
    cliCall("c1", "list_vaults", { q: 1 });
    await until(() => cliText("c1"));
    expect(platform).toHaveLength(1);
    expect(platform[0]).toMatchObject({ turnId: "plat-turn-1", contentVaultIds: VAULTS, agent: "Agent.Coder", name: "list_vaults", userText: "put it in vault X" });
    expect(cliText("c1")).toBe(JSON.stringify({ ok: true })); // the real answer, not the old "re-attached" error
    expect(cliResult("c1")!.isError).toBeFalsy();
    expect(of(events, "tool_start")).toHaveLength(1);
    expect(of(events, "tool")).toHaveLength(1);
  });

  // Spec: V2 — a live sendTurn claims too (one runner), with the fields from the bridge.
  it("T1b the page that started a live job claims its calls and runs each once with the job's fields", async () => {
    const c = await boot();
    const { turnId } = await startJob(c);
    cliCall("c1");
    await until(() => cliText("c1"));
    expect(platform).toHaveLength(1);
    expect(platform[0]).toMatchObject({ contentVaultIds: VAULTS, agent: "Agent.Coder", name: "list_vaults", userText: "put it in vault X" });
    const post = JSON.parse(calls.find((x) => x.method === "POST" && x.url.endsWith("/v1/turn"))!.body);
    expect(post.live).toBe(true);
    expect(post.pageId).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(post.toolContext).toMatchObject({ principal: PRINCIPAL, userText: "put it in vault X", fields: { contentVaultIds: VAULTS, agent: "Agent.Coder" } });
    expect(post.toolContext.fields.userText).toBeUndefined(); // the userText is built at each claim, not stored twice
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-claim"))).toHaveLength(1);
    expect(JSON.parse(calls.find((x) => x.url.endsWith("/v1/tool-result"))!.body).pageId).toBe(post.pageId);
    expect(turnId).toBeTruthy();
  });
});

describe("two tabs on one job (F2)", () => {
  // Spec: V3 — a second tab neither runs a call twice nor answers it with an error.
  it("T2 two pages attached: each of 20 calls reaches the platform exactly once and none is answered with an error", async () => {
    const c = await boot();
    const { turnId } = await startJob(c);
    const b = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(b, turnId, events);
    await until(() => of(events, "link").length > 0);
    platformImpl = async (body) => {
      await sleep(5);
      return json(200, { result: JSON.stringify({ ran: body.arguments }) });
    };
    for (let i = 0; i < 20; i++) cliCall(`c${i}`, "list_vaults", { i });
    await until(() => rows("mcp-result").length === 20);
    expect(rows("mcp-result").every((r) => !(r.reply as { isError?: boolean }).isError)).toBe(true);
    for (let i = 0; i < 20; i++) expect(cliText(`c${i}`)).toBe(JSON.stringify({ ran: JSON.stringify({ i }) }));
    expect(platform).toHaveLength(20);
    expect(new Set(platform.map((x) => x.arguments)).size).toBe(20);
    // Each call was claimed by both pages: one won, the other did nothing and said nothing.
    const claims = calls.filter((x) => x.url.endsWith("/v1/tool-claim"));
    expect(claims.length).toBeGreaterThanOrEqual(20);
    await until(() => of(events, "tool_start").length === of(events, "tool").length); // a handler of this page may still be finishing its last call
    expect(of(events, "tool_start")).toHaveLength(of(events, "tool").length); // a page that lost shows no tool events for it
  });
});

describe("a call in flight when the page goes (F3)", () => {
  // Spec: V2 — after the grace the CLI is told; the call is not run again by the new page.
  it("T3 reload with a call in flight: after the grace the CLI gets the sentence; the platform saw it exactly once", async () => {
    const c = await boot({}, { pageGraceMs: 500 });
    const { turnId } = await startJob(c);
    let release: (r: Response) => void = () => undefined;
    platformImpl = () => new Promise<Response>((r) => { release = r; }); // the platform call hangs: the page goes while it runs
    cliCall("c1");
    await until(() => platform.length === 1);
    const old = pageIdOfStart();
    deadPages.add(old); // the reload: this page can reach the bridge no more
    for (const b of breakers.splice(0)) b();
    const b = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(b, turnId, events);
    await until(() => of(events, "link").some((e) => (e.data as { state?: string }).state === "attached"));
    await sleep(200);
    expect(cliResult("c1")).toBeUndefined(); // not before the grace
    await until(() => cliResult("c1"));
    expect(isGone(cliText("c1"))).toBe(true);
    expect(cliResult("c1")!.isError).toBe(true);
    expect(platform).toHaveLength(1); // the new page never ran it
    expect(of(events, "tool_start")).toEqual([]);
    release(json(200, { result: "{}" })); // the old page's request ends in a closed room
  });

  // Spec: V2 — a drop shorter than the grace loses nothing.
  it("T4 the same page loses its network for less than the grace: the answer still arrives", async () => {
    const c = await boot({}, { pageGraceMs: 6000 });
    await startJob(c);
    let release: (r: Response) => void = () => undefined;
    platformImpl = () => new Promise<Response>((r) => { release = r; });
    cliCall("c1");
    await until(() => platform.length === 1);
    for (const b of breakers.splice(0)) b(); // the streams break; the page re-attaches by itself after about a second
    await until(() => calls.filter((x) => /\/events\?/.test(x.url)).length >= 1);
    await sleep(300);
    expect(cliResult("c1")).toBeUndefined();
    release(json(200, { result: JSON.stringify({ late: true }) }));
    await until(() => cliText("c1"));
    expect(cliText("c1")).toBe(JSON.stringify({ late: true }));
    expect(platform).toHaveLength(1);
  });
});

describe("a call while no page is open (D5)", () => {
  // Spec: V2 — it waits, and runs when a page comes back.
  it("T5 a call made while no page is open runs when a page comes back", async () => {
    await boot({}, { pageGraceMs: 300 });
    const id = await rawLiveTurn(); // its page is gone at once
    await sleep(900); // past the grace
    cliCall("c1");
    await sleep(600);
    expect(cliResult("c1")).toBeUndefined(); // nobody to run it, and nobody claimed it: it waits, it is not failed
    const c = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(c, id, events);
    await until(() => cliText("c1"));
    expect(platform).toHaveLength(1);
    expect(cliText("c1")).toBe(JSON.stringify({ ok: true }));
  });
});

describe("messages sent into a job (F4, D8)", () => {
  // Spec: V2 — the platform decides the vaults of a write from userText; a later message naming another vault must be in it.
  it("T6 a message into the job naming another vault: the next call's userText holds both texts, in order", async () => {
    const c = await boot();
    const { turnId } = await startJob(c);
    expect(await c.sendInput(turnId, "put this in vault Y instead")).toEqual({ status: "sent" });
    cliCall("c1");
    await until(() => cliText("c1"));
    expect(platform[0]!.userText).toBe("put it in vault X\n\nput this in vault Y instead");
    expect(platform[0]!.contentVaultIds).toEqual(VAULTS); // the original vaults are not dropped
    // The same from a page that re-attached after a reload.
    const b = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(b, turnId, events);
    await until(() => of(events, "link").length > 0);
    expect(await c.sendInput(turnId, "and vault Z")).toEqual({ status: "sent" });
    cliCall("c2");
    await until(() => cliText("c2"));
    expect(platform[1]!.userText).toBe("put it in vault X\n\nput this in vault Y instead\n\nand vault Z");
  });

  // Spec: D8 — the table of cases.
  describe("jobUserText (D8)", () => {
    const U = (n: number, ch = "a") => ch.repeat(n);
    const emoji = "\u{1F600}"; // a surrogate pair (2 units)
    it.each([
      ["no text", [], ""],
      ["one text is the text", ["hello"], "hello"],
      ["two that fit are joined by a blank line", ["one", "two"], "one\n\ntwo"],
      ["three that fit stay in order", ["a", "b", "c"], "a\n\nb\n\nc"],
    ] as [string, string[], string][])("%s", (_n, texts, want) => {
      expect(jobUserText(texts)).toBe(want);
    });
    it("a first text of 20,000 and a later one that still fit: nothing is cut", () => {
      const t = [U(20_000), "short"];
      expect(jobUserText(t)).toBe(t.join("\n\n"));
    });
    it("over the cap: the first text is cut to 8,000, then the newest later texts that fit, in order", () => {
      const first = U(20_000, "f");
      const older = U(9_000, "o");
      const mid = U(9_000, "m");
      const newest = U(5_000, "n");
      const out = jobUserText([first, older, mid, newest]);
      expect(out.length).toBeLessThanOrEqual(MAX_USER_TEXT);
      expect(out).toBe([U(8_000, "f"), mid, newest].join("\n\n")); // 8000 + 9000 + 5000 + 4 = 22004; the older one (9,000 more) does not fit and is left out whole
    });
    it("an older text is dropped whole, never cut", () => {
      const out = jobUserText([U(10_000, "f"), U(10_000, "a"), U(10_000, "b")]);
      expect(out).toBe([U(8_000, "f"), U(10_000, "b")].join("\n\n"));
    });
    it("the newest alone too long: it is cut like capUserText cuts, after the first text", () => {
      const out = jobUserText(["first", U(30_000, "z")]);
      expect(out.length).toBeLessThanOrEqual(MAX_USER_TEXT);
      expect(out.startsWith("first\n\nzzz")).toBe(true);
      expect(out.length).toBe(MAX_USER_TEXT);
    });
    it("a surrogate pair is never split by the cut of the newest text", () => {
      const room = MAX_USER_TEXT - "first".length - 2;
      const out = jobUserText(["first", U(room - 1, "z") + emoji + "tail"]);
      expect(out.length).toBeLessThanOrEqual(MAX_USER_TEXT);
      const last = out.charCodeAt(out.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    });
    it("a surrogate pair at the cut of the first text is not split", () => {
      const first = U(7_999, "f") + emoji + U(5_000, "g");
      const out = jobUserText([first, U(20_000, "x")]);
      const part = out.split("\n\n")[0]!;
      expect(part.length).toBe(7_999);
      const last = part.charCodeAt(part.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    });
  });
});

describe("whose context it is (D7)", () => {
  // Spec: D7 — a page of another sign-in never claims, and so never runs the call.
  it("T7 a job of another principal is not claimed by this page", async () => {
    await boot({}, { pageGraceMs: 400 });
    const id = await rawLiveTurn({ principal: "https://someone.else/base" });
    const c = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(c, id, events);
    await until(() => of(events, "link").length > 0);
    cliCall("c1");
    await sleep(800);
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-claim"))).toEqual([]); // nothing was claimed
    expect(platform).toEqual([]);
    expect(of(events, "tool_start")).toEqual([]);
    expect(cliResult("c1")).toBeUndefined(); // the call waits for a page of the right person
  });

  it("T7b a job with no readable context (an older page started it) is not claimed either: fail closed", async () => {
    await boot();
    const id = await rawLiveTurn({ withContext: false });
    const c = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(c, id, events);
    await until(() => of(events, "link").length > 0);
    cliCall("c1");
    await sleep(500);
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-claim"))).toEqual([]);
    expect(platform).toEqual([]);
  });

  it("T7c the principal frame names a hash, not the principal", async () => {
    await boot();
    const id = await rawLiveTurn();
    const res = await realFetch(`http://127.0.0.1:${bridge!.port}/v1/turns/${id}/events?after=0&page=page-probe-0000000000`, { headers: { "x-bridge-secret": secret } });
    const reader = res.body!.getReader();
    let buf = "";
    const dec = new TextDecoder();
    const stop = Date.now() + 2000;
    // A deadline: a bridge that never says it must fail this test, not hang it.
    while (!buf.includes("tool_principal") && Date.now() < stop) {
      const r = await Promise.race([reader.read(), sleep(500).then(() => null)]);
      if (r === null) continue;
      if (r.done) break;
      buf += dec.decode(r.value);
    }
    void reader.cancel();
    expect(buf).toContain("principalHash");
    expect(buf).not.toContain(PRINCIPAL);
  });
});

describe("a hand-off with a re-attached page (D9)", () => {
  const hop = { id: "hop1", system: "sys", task: "do it", tools: [] as unknown[], role: "coder", answer: { done: true } };
  // Spec: D9 — a NEW hand-off from the re-attached page is a nested turn of the same parent.
  it("T8 a hand-off after a reload runs as a nested turn linked to the same parent, and its answer reaches the CLI", async () => {
    await boot({ FAKE_STREAM_MANUAL: "0" });
    const id = await rawLiveTurn();
    const c = otherPage();
    const events: ClaudeCodeStreamEvent[] = [];
    attachFrom(c, id, events);
    await until(() => of(events, "link").length > 0);
    platformImpl = (body) => (body.name === "run_named_role" ? json(200, { result: "{}", hop }) : json(200, { result: "{}" }));
    cliCall("h1", "run_named_role", { role: "coder" });
    await until(() => cliText("h1"));
    expect(JSON.parse(cliText("h1")!)).toMatchObject({ done: true, content: "started" });
    const nested = calls.filter((x) => x.method === "POST" && x.url.endsWith("/v1/turn")).map((x) => JSON.parse(x.body));
    expect(nested).toHaveLength(1);
    expect(nested[0]).toMatchObject({ parentTurnId: id, prompt: "do it", approvals: 1 });
    expect(typeof nested[0].parentCallId).toBe("string");
    expect(platform.map((x) => x.name)).toEqual(["run_named_role", "hop_done"]);
    expect(platform[1]).toMatchObject({ turnId: "plat-turn-1", contentVaultIds: VAULTS }); // the hand-off's calls carry the job's fields too
  });

  // Spec: D9 / D4 — a hand-off in flight when the page goes is stopped; its nested child is not left running.
  it("T8b a hand-off in flight at a reload leaves no child process", async () => {
    const c = await boot({ FAKE_STREAM_NESTED_HANG: "1" }, { pageGraceMs: 400 });
    await startJob(c);
    platformImpl = (body) => (body.name === "run_named_role" ? json(200, { result: "{}", hop }) : json(200, { result: "{}" }));
    cliCall("h1", "run_named_role", { role: "coder" });
    const pid = (await until(() => rows("nested")[0])).pid as number;
    expect(alive(pid)).toBe(true);
    deadPages.add(pageIdOfStart()); // the reload
    for (const b of breakers.splice(0)) b();
    await until(() => !alive(pid));
    await until(() => cliText("h1"));
    expect(isGone(cliText("h1"))).toBe(true); // the page that ran the hand-off is gone: it may or may not have finished
  });
});

describe("what does not change (D10, T9)", () => {
  // Spec: D10 — a bridge that does not say toolClaims gets no live turn, as 0.4.3 did.
  it.each([
    ["liveTurns without toolClaims", (h: Record<string, unknown>) => { const { toolClaims: _t, ...rest } = h; return rest; }],
    ["toolClaims without liveTurns", (h: Record<string, unknown>) => { const { liveTurns: _l, ...rest } = h; return rest; }],
  ])("T9 a bridge with %s: the turn runs one-shot (no live, no pageId, no toolContext, no claim)", async (_n, hello) => {
    const c = await boot({ FAKE_STREAM_MANUAL: "0" }, {}, hello);
    const reply = await c.sendTurn(MSGS, { thread: "t", mode: "code", live: true, contentVaultIds: VAULTS });
    expect(reply.content).toBe("started");
    expect(reply.live).toBeUndefined();
    const post = JSON.parse(calls.find((x) => x.method === "POST" && x.url.endsWith("/v1/turn"))!.body);
    expect(post.live).toBeUndefined();
    expect(post.pageId).toBeUndefined();
    expect(post.toolContext).toBeUndefined();
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-claim"))).toEqual([]);
  });

  it("T9b a one-shot turn runs its tool call as before: no claim, no pageId on the answer", async () => {
    // The stand-in stays alive until it is stopped (a one-shot turn's CLI has no stream-json input), so the call can be made.
    const c = await boot({ FAKE_STREAM_NESTED_HANG: "1" });
    const ac = new AbortController();
    const p = c.sendTurn(MSGS, { thread: "t", mode: "code", contentVaultIds: VAULTS, agent: "Agent.Coder", signal: ac.signal });
    p.catch(() => undefined);
    await until(() => rows("nested").length >= 1);
    cliCall("c1");
    await until(() => cliText("c1"));
    expect(platform[0]).toMatchObject({ contentVaultIds: VAULTS, agent: "Agent.Coder", userText: "put it in vault X" });
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-claim"))).toEqual([]);
    expect(JSON.parse(calls.find((x) => x.url.endsWith("/v1/tool-result"))!.body).pageId).toBeUndefined();
    ac.abort();
  });

  it("T9c bridgeInfo says toolClaims for a paired caller and the client sends live only then", async () => {
    const c = await boot();
    expect((await c.bridgeInfo()).toolClaims).toBe(true);
    expect((await c.bridgeInfo()).liveTurns).toBe(true);
  });
});

describe("lost requests and answers on a live job (H1, H2, H3)", () => {
  const kinds: [string, Fault][] = [["the request is lost", "req"], ["the answer is lost", "ans"], ["a 503", 503]];
  const jobStillGoes = async (c: ClaudeCodeClient, events: ClaudeCodeStreamEvent[]) => {
    expect((await c.listTurns()).length).toBe(1); // the bridge still lists it
    expect(of(events, "turn_end")).toEqual([]);
    expect(of(events, "turn_gone")).toEqual([]);
    cliCall("next");
    await until(() => cliText("next"));
    expect(cliText("next")).toBe(JSON.stringify({ ok: true })); // and the next call works
  };

  // Spec: V2 Job.Survival — a claim that does not get through does not hang the call for 30 minutes.
  it.each([...kinds, ["an unreadable 200", "bad" as Fault]])("H1 a claim whose %s twice: the call runs once, with one claimId, and the CLI gets the answer", async (_n, kind) => {
    const c = await boot();
    await startJob(c);
    faultFirst("/v1/tool-claim", kind as Fault, 2);
    cliCall("c1");
    await until(() => cliText("c1"), 15000);
    expect(cliText("c1")).toBe(JSON.stringify({ ok: true }));
    expect(platform).toHaveLength(1);
    const ids = calls.filter((x) => x.url.endsWith("/v1/tool-claim")).map((x) => JSON.parse(x.body).claimId as string);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    expect(new Set(ids).size).toBe(1);
  });

  // Spec: V2 — a tool answer that does not get through is posted again (same bytes), the tool is not run again, and the job is not ended.
  it.each(kinds)("H2 a tool answer whose %s twice: the CLI gets it, the tool ran once, the job goes on", async (_n, kind) => {
    const c = await boot();
    const { events } = await startJob(c);
    faultFirst("/v1/tool-result", kind, 2);
    cliCall("c1");
    await until(() => cliText("c1"), 15000);
    expect(cliText("c1")).toBe(JSON.stringify({ ok: true }));
    expect(platform).toHaveLength(1);
    await until(() => calls.filter((x) => x.url.endsWith("/v1/tool-result")).length >= 3, 15000); // the page goes on trying after the CLI has its answer when the answer was lost
    const bodies = calls.filter((x) => x.url.endsWith("/v1/tool-result")).map((x) => x.body);
    expect(new Set(bodies).size).toBe(1);
    fault = null;
    await jobStillGoes(c, events);
  });

  // Spec: V2 — 404 on the answer means the call is closed: dropped quietly, the job goes on.
  it("H2b a 404 on a tool answer drops it quietly and the job goes on", async () => {
    const c = await boot();
    const { events } = await startJob(c);
    faultFirst("/v1/tool-result", 404, 1);
    cliCall("c1");
    await until(() => platform.length === 1);
    await sleep(500);
    fault = null;
    await jobStillGoes(c, events);
    expect(platform).toHaveLength(2); // the first call ran once, the second ran once
  });

  // Spec: V2 / H3 — an approval is answered once with the person's own choice; a try that did not get through repeats the same choice.
  it.each(kinds)("H3 an approval answer whose %s twice: the CLI gets the person's choice, the page asked once, the job goes on", async (_n, kind) => {
    const c = await boot();
    let asked = 0;
    const { events } = await startJob(c, { approval: "each-write", onApproval: () => { asked++; return true; } });
    faultFirst("/v1/approval", kind, 2);
    ctl({ cmd: "mcp", ref: "a1", tool: "bridge_approve", arguments: { tool_name: "Write", input: { file_path: path.join(dir, "MyCode", "x.txt"), content: "x" }, tool_use_id: "tu1" } });
    await until(() => cliText("a1"), 15000);
    expect(JSON.parse(cliText("a1")!).behavior).toBe("allow");
    expect(asked).toBe(1);
    await until(() => calls.filter((x) => x.url.endsWith("/v1/approval")).length >= 3, 15000);
    const bodies = calls.filter((x) => x.url.endsWith("/v1/approval")).map((x) => x.body);
    expect(new Set(bodies).size).toBe(1); // the same decision every time
    fault = null;
    await jobStillGoes(c, events);
  });

  it("H3b a refused approval stays refused through a lost answer", async () => {
    const c = await boot();
    await startJob(c, { approval: "each-write", onApproval: () => false });
    faultFirst("/v1/approval", "ans", 2);
    ctl({ cmd: "mcp", ref: "a1", tool: "bridge_approve", arguments: { tool_name: "Write", input: { file_path: path.join(dir, "MyCode", "x.txt"), content: "x" }, tool_use_id: "tu1" } });
    await until(() => cliText("a1"), 15000);
    expect(JSON.parse(cliText("a1")!).behavior).toBe("deny");
    expect(new Set(calls.filter((x) => x.url.endsWith("/v1/approval")).map((x) => x.body)).size).toBe(1);
  });
});

describe("soak at the client (H5)", () => {
  /** A small seeded random number generator (mulberry32): the same seed gives the same run of choices. */
  const rngOf = (seed: number) => () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Spec: V2 Job.Survival, V3 — real bridge, stand-in CLI, stub platform; requests and answers on claim, tool answer and event stream are lost at random, pages reload (new client objects) and a second page is always there.
  it.each([11, 22, 33, 44, 55])("S seed %i: 200 calls, random losses and reloads: nothing runs twice, every call is answered, one turn_end, never ended early", async (seed) => {
    console.log(`soak seed ${seed}`);
    const rnd = rngOf(seed);
    const pick = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
    const c0 = await boot({}, { pageGraceMs: 1500 });
    platformImpl = async (body) => {
      await sleep(pick(2, 25));
      return json(200, { result: JSON.stringify({ ran: body.arguments }) });
    };
    const ended: string[] = []; // job-end events seen before the job was told to end
    let exitSent = false;
    const watch = (events: ClaudeCodeStreamEvent[]) => (e: ClaudeCodeStreamEvent) => {
      events.push(e);
      if (!exitSent && (e.event === "turn_end" || e.event === "turn_gone")) ended.push(e.event);
    };
    const events0: ClaudeCodeStreamEvent[] = [];
    const first = await startJob(c0, { onEvent: watch(events0) });
    const turnId = first.turnId;
    const pages: { client: ClaudeCodeClient; pageId: string; events: ClaudeCodeStreamEvent[]; ac: AbortController }[] = [{ client: c0, pageId: pageIdOfStart(), events: events0, ac: new AbortController() }];
    const addPage = async () => {
      const from = calls.length;
      const client = otherPage();
      const events: ClaudeCodeStreamEvent[] = [];
      const ac = new AbortController();
      client.attachTurn(turnId, { thread: "t", after: 0, onEvent: watch(events), signal: ac.signal });
      const pageId = await until(() => calls.slice(from).map((x) => /page=([A-Za-z0-9_-]+)/.exec(x.url)?.[1]).find(Boolean) as string | undefined);
      pages.push({ client, pageId, events, ac });
    };
    await addPage(); // the second page, from the start
    // Losses: a request or an answer of a claim or a tool answer, and a request for the event stream, at random.
    fault = (u) => {
      if (rnd() >= 0.1) return null;
      if (u.endsWith("/v1/tool-claim") || u.endsWith("/v1/tool-result")) return rnd() < 0.5 ? "req" : "ans";
      if (/\/events\?/.test(u)) return "req";
      return null;
    };
    const issue = (async () => {
      for (let i = 0; i < 200; i++) {
        cliCall(`s${i}`, "list_vaults", { i });
        await sleep(pick(4, 30));
      }
    })();
    // Reloads and dropped streams while the calls go.
    let reloads = 0;
    while (rows("mcp-result").length < 200 && reloads < 40) {
      await sleep(pick(250, 800));
      if (rnd() < 0.3) { for (const b of breakers.splice(0)) b(); continue; } // the network drops: every stream breaks, the pages re-attach by themselves
      const live = pages.filter((p) => !deadPages.has(p.pageId));
      if (live.length === 0) break;
      const victim = live[pick(0, live.length - 1)]!;
      deadPages.add(victim.pageId); // the reload: this page object reaches nothing any more
      for (const b of breakers.splice(0)) b();
      reloads++;
      await addPage();
      if (pages.filter((p) => !deadPages.has(p.pageId)).length < 2) await addPage();
    }
    await issue;
    await until(() => rows("mcp-result").length === 200, 90_000);
    // 1. no call reaches the platform twice; 2. every call ends with the platform's answer or the sentence.
    const perCall = new Map<string, number>();
    for (const p of platform) perCall.set(String(p.arguments), (perCall.get(String(p.arguments)) ?? 0) + 1);
    expect([...perCall.values()].filter((n) => n > 1)).toEqual([]);
    let answered = 0;
    let gone = 0;
    for (let i = 0; i < 200; i++) {
      const text = cliText(`s${i}`);
      if (isGone(text)) { gone++; expect(cliResult(`s${i}`)!.isError).toBe(true); }
      else { answered++; expect(text).toBe(JSON.stringify({ ran: JSON.stringify({ i }) })); expect(perCall.get(JSON.stringify({ i }))).toBe(1); }
    }
    expect(answered + gone).toBe(200);
    // 3. the job is still listed and no page has been told it ended; then it ends once.
    const live = pages.filter((p) => !deadPages.has(p.pageId));
    expect((await live[0]!.client.listTurns()).map((t) => t.turnId)).toEqual([turnId]);
    expect(ended).toEqual([]);
    exitSent = true;
    ctl({ cmd: "exit", code: 0 });
    for (const p of live) await until(() => of(p.events, "turn_end").length >= 1, 20_000);
    await sleep(1500);
    for (const p of live) expect(of(p.events, "turn_end")).toHaveLength(1);
    for (const p of live) expect(of(p.events, "turn_gone")).toEqual([]);
    console.log(`soak seed ${seed}: calls 200, answered ${answered}, sentence ${gone}, platform runs ${platform.length}, reloads ${reloads}`);
    for (const p of pages) p.ac.abort();
  }, 240_000);
});

describe("a platform call with no definite answer (T1d)", () => {
  const NO_ANSWER = "The platform gave no answer. The call may or may not have run. Check the result on the platform before you repeat it.";
  const callAndRead = async (ref = "c1", tool = "list_vaults") => {
    cliCall(ref, tool);
    await until(() => cliText(ref), 15000);
    return { text: cliText(ref)!, isError: cliResult(ref)!.isError };
  };
  const errorOf = (text: string) => (JSON.parse(text) as { error: string }).error;

  // Spec: V2 — the AI is not told a call FAILED while the platform may still be running it; it is told the outcome is unknown.
  it("U1 the page's fetch rejects after the stub got the call: the sentence, and the stub saw the call once", async () => {
    const c = await boot();
    await startJob(c);
    platformImpl = () => Promise.reject(new TypeError("Failed to fetch"));
    const r = await callAndRead();
    expect(errorOf(r.text)).toBe(NO_ANSWER);
    expect(r.isError).toBe(true);
    expect(platform).toHaveLength(1);
    await sleep(300);
    expect(platform).toHaveLength(1); // never retried by itself
  });

  it("U2 the answer's body breaks after the headers, and a 200 whose JSON cannot be read: the sentence", async () => {
    const c = await boot();
    await startJob(c);
    platformImpl = () => new Response(new ReadableStream({ start(ctl) { ctl.enqueue(new TextEncoder().encode('{"res')); ctl.error(new TypeError("body broke")); } }), { status: 200, headers: { "content-type": "application/json" } });
    expect(errorOf((await callAndRead("c1")).text)).toBe(NO_ANSWER);
    platformImpl = () => new Response("<<not json>>", { status: 200 });
    expect(errorOf((await callAndRead("c2")).text)).toBe(NO_ANSWER);
    expect(platform).toHaveLength(2);
  });

  it.each([[502, "<html>Bad gateway</html>"], [503, ""], [504, "<html>timeout</html>"], [524, "<html>A timeout occurred</html>"], [521, "<html>down</html>"]] as [number, string][])("U3 a %i with no JSON from the platform: the sentence", async (status, html) => {
    const c = await boot();
    await startJob(c);
    platformImpl = () => new Response(html, { status, headers: { "content-type": "text/html" } });
    expect(errorOf((await callAndRead()).text)).toBe(NO_ANSWER);
  });

  it.each([[500, { error: "the platform broke while doing it" }], [403, { message: "this person may not do that" }], [502, { error: "the upstream said no way" }]] as [number, unknown][])("U3b a %i with the platform's own JSON: today's text, not the sentence", async (status, body) => {
    const c = await boot();
    await startJob(c);
    platformImpl = () => json(status, body);
    const r = await callAndRead();
    const want = (body as { error?: string; message?: string }).error ?? (body as { message: string }).message;
    expect(errorOf(r.text)).toBe(want);
    expect(r.isError).toBe(true);
  });

  // Spec: V2 — a failure BEFORE the request was sent keeps today's text: the platform was never asked.
  it("U4 getAuthHeaders throws: today's text, and the stub saw nothing", async () => {
    const c = await boot();
    await startJob(c);
    authImpl = async (_m, u) => {
      if (u === TOOL_URL) throw new Error("sign-in is not ready");
      return {};
    };
    const r = await callAndRead();
    expect(errorOf(r.text)).toBe("sign-in is not ready");
    expect(platform).toEqual([]);
  });

  // Spec: V2 / D4 — a page that is gone for good cannot post anything; the bridge's own sentence still comes after the grace.
  it("U5 the page is gone for good before it can post: the bridge's D4 sentence still comes", async () => {
    const c = await boot({}, { pageGraceMs: 500 });
    await startJob(c);
    let fail: (e: unknown) => void = () => undefined;
    platformImpl = () => new Promise<Response>((_, rej) => { fail = rej; });
    cliCall("c1");
    await until(() => platform.length === 1);
    deadPages.add(pageIdOfStart()); // the page can reach the bridge no more...
    for (const b of breakers.splice(0)) b();
    fail(new TypeError("Failed to fetch")); // ...and its platform request dies with it
    await until(() => cliText("c1"), 10000);
    expect(isGone(cliText("c1"))).toBe(true);
  });

  // Spec: V2 — a hand-off cut off after it started says the Agent may have done part of its work; one refused before it started keeps today's text.
  it("U6 a nested hand-off cut off (its stream breaks): the Agent may have done part of its work; HAND_OFF_FAILED_NEXT stays", async () => {
    const c = await boot({ FAKE_STREAM_NESTED_HANG: "1" });
    await startJob(c);
    platformImpl = (body) => (body.name === "run_named_role" ? json(200, { result: "{}", hop: { id: "hop1", system: "sys", task: "do it", tools: [], role: "coder", answer: { done: true } } }) : json(200, { result: "{}" }));
    cliCall("h1", "run_named_role");
    await until(() => rows("nested").length === 1);
    for (const b of breakers.splice(0)) b(); // the nested stream (and the others) break
    await until(() => cliText("h1"), 15000);
    const r = JSON.parse(cliText("h1")!) as Record<string, string>;
    expect(r.error).toContain("may have done part of its work");
    expect(r.error).toContain("Check the result");
    expect(r.role).toBe("coder");
    expect(r.next).toContain("Do not call this hand-off again");
  });

  it("U6b a hand-off the bridge refuses before it starts keeps today's text", async () => {
    const c = await boot();
    await startJob(c);
    platformImpl = (body) => (body.name === "run_named_role" ? json(200, { result: "{}", hop: { id: "hop1", system: "sys", task: "do it", tools: [], role: "coder", answer: { done: true } } }) : json(200, { result: "{}" }));
    faultFirst("/v1/turn", 429, 1);
    cliCall("h1", "run_named_role");
    await until(() => cliText("h1"), 15000);
    const r = JSON.parse(cliText("h1")!) as Record<string, string>;
    expect(r.error).toBe("the Agent's run failed");
    expect(r.next).toContain("Do not call this hand-off again");
  });

  // Spec: V2 — the rule is about the outcome, so a one-shot turn gets it too.
  it("U7 a one-shot turn: the same sentence", async () => {
    const c = await boot({ FAKE_STREAM_NESTED_HANG: "1" });
    const ac = new AbortController();
    const p = c.sendTurn(MSGS, { thread: "t", mode: "code", signal: ac.signal });
    p.catch(() => undefined);
    await until(() => rows("nested").length >= 1);
    platformImpl = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(errorOf((await callAndRead()).text)).toBe(NO_ANSWER);
    ac.abort();
  });

  it("U8 Stop: a call whose page pressed Stop posts nothing (as today)", async () => {
    const c = await boot();
    const ac = new AbortController();
    await startJob(c, { signal: ac.signal });
    platformImpl = (body) => new Promise<Response>((_, rej) => { void body; setTimeout(() => rej(new TypeError("Failed to fetch")), 300); });
    cliCall("c1");
    await until(() => platform.length === 1);
    ac.abort();
    await sleep(900);
    expect(calls.filter((x) => x.url.endsWith("/v1/tool-result"))).toEqual([]);
  });
});
