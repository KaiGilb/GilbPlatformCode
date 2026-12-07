// @vitest-environment node
/**
 * Client 0.5.5 (as 0.4.12; bridge 0.8.4, batch CL12): at most 3 hand-offs open per page, a true "busy", a visible wait, and the platform's limits passed on.
 * MOCK, every test: a stub `fetch` plays the platform and the bridge (nested turns are streams the test holds open and releases). No real bridge, no CLI, no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, ClaudeCodeBridgeError, type ClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const BRIDGE = "http://127.0.0.1:47821";
const PRINCIPAL = "https://p.example/base";
const BUSY = "The Claude Code bridge is running, but this browser's connections to it are all in use by this page. Wait for the running hand-offs to finish.";
const OTHER_TABS = "If the bridge window is open and running, other GilbApp tabs may be using all of this browser's connections to it: close them or wait.";
const WAIT_TEXT = "Waiting for a free connection to the bridge…";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const TOOL = (name: string) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 4000) => {
  for (let i = 0; i < ms / 5; i++) {
    if (fn()) return;
    await sleep(5);
  }
  throw new Error("timed out waiting");
};
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, clear: () => m.clear(), get length() { return m.size; } } as Storage;
}
const mk = (extra: Record<string, unknown> = {}) => {
  const c = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage: memoryStorage(), ...extra } as never);
  c.save("s3cret");
  return c;
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ------------------------------------------------------------------ the cap
interface Nested {
  callId: string;
  release: () => void;
}
let nestedOpen: Nested[] = [];
let nestedStarted: string[] = [];
let peak = 0;
let parentTurns = 0;
let posts: { path: string; body: Record<string, unknown> }[] = [];
let hopDoneReply: () => Response = () => json(200, { result: "{}" });
let toolUrlBodies: Record<string, unknown>[] = [];

/** Each parent turn asks for `calls[turn]` hand-offs at once. A nested turn is a stream the test releases. */
function stubHandOffs(calls: string[][]) {
  nestedOpen = [];
  nestedStarted = [];
  peak = 0;
  parentTurns = 0;
  posts = [];
  toolUrlBodies = [];
  hopDoneReply = () => json(200, { result: "{}" });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (u === CONTEXT_URL) return json(200, { system: "s", tools: [TOOL("run_named_role")] });
    if (u === `${BRIDGE}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.11" });
    if (u === TOOL_URL) {
      toolUrlBodies.push(body!);
      if (body!.name === "hop_done") return hopDoneReply();
      const n = JSON.parse(String(body!.arguments)).n as string;
      return json(200, { result: "{}", hop: { id: `hop-${n}`, system: "sys", task: `task ${n}`, tools: [], role: "coder", answer: { done: true, n } } });
    }
    if (u === `${BRIDGE}/v1/turn`) {
      if (body && body.parentTurnId !== undefined) {
        const callId = String(body.parentCallId);
        nestedStarted.push(callId);
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
        const entry: Nested = {
          callId,
          release: () => {
            nestedOpen = nestedOpen.filter((x) => x !== entry);
            try {
              ctl.enqueue(enc.encode(`event: start\ndata: ${JSON.stringify({ ok: true, turnId: `n-${callId}` })}\n\nevent: message\ndata: ${JSON.stringify({ role: "assistant", content: `finished ${callId}`, model: "m" })}\n\n`));
              ctl.close();
            } catch {
              /* the reader left */
            }
          },
        };
        nestedOpen.push(entry);
        peak = Math.max(peak, nestedOpen.length);
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      const mine = calls[parentTurns++] ?? [];
      return sse([["start", { ok: true, turnId: `t${parentTurns}` }], ...mine.map((n) => ["tool_request", { id: n, name: "run_named_role", arguments: JSON.stringify({ n }) }] as [string, unknown]), ["message", { role: "assistant", content: "done", model: "m" }]]);
    }
    if (u.startsWith(`${BRIDGE}/v1/tool-result`)) {
      posts.push({ path: "/v1/tool-result", body: body! });
      return json(200, { ok: true });
    }
    return json(200, { ok: true });
  });
}
const MSGS = [{ role: "user" as const, content: "go" }];
const run = (c: ClaudeCodeClient, thread: string, events: ClaudeCodeStreamEvent[] = []) =>
  c.sendTurn(MSGS, { thread, onApproval: async () => true, onEvent: (e: ClaudeCodeStreamEvent) => events.push(e) } as never);
const answerOf = (callId: string) => {
  const p = posts.find((x) => x.body.id === callId);
  return p ? (JSON.parse(String(p.body.result)) as Record<string, unknown>) : null;
};

describe("at most 3 hand-offs open per page, across turns", () => {
  it("5 hand-offs asked by 2 turns: never more than 3 open, a queued one starts when one closes, and all 5 finish with no error", async () => {
    stubHandOffs([["a1", "a2", "a3"], ["b1", "b2"]]);
    const c = mk();
    const both = Promise.all([run(c, "A"), run(c, "B")]);
    await until(() => nestedStarted.length >= 3);
    await sleep(60); // a 4th must not start by itself
    expect(nestedStarted).toHaveLength(3);
    expect(nestedOpen).toHaveLength(3);
    nestedOpen[0]!.release();
    await until(() => nestedStarted.length === 4);
    await sleep(40);
    expect(nestedStarted).toHaveLength(4);
    expect(nestedOpen).toHaveLength(3);
    nestedOpen[0]!.release();
    await until(() => nestedStarted.length === 5);
    while (nestedOpen.length > 0) {
      nestedOpen[0]!.release();
      await sleep(5);
    }
    await both;
    expect(peak).toBe(3);
    expect(nestedStarted.slice().sort()).toEqual(["a1", "a2", "a3", "b1", "b2"]);
    for (const id of ["a1", "a2", "a3", "b1", "b2"]) {
      const a = answerOf(id)!;
      expect(a).toMatchObject({ done: true, content: `finished ${id}` });
      expect(a).not.toHaveProperty("error");
    }
    expect(posts.every((p) => p.body.isError === false)).toBe(true);
  });

  it("one turn alone is held to 3 as well", async () => {
    stubHandOffs([["a1", "a2", "a3", "a4"]]);
    const c = mk();
    const p = run(c, "A");
    await until(() => nestedStarted.length >= 3);
    await sleep(40);
    expect(nestedStarted).toHaveLength(3);
    nestedOpen[0]!.release();
    await until(() => nestedStarted.length === 4);
    while (nestedOpen.length > 0) {
      nestedOpen[0]!.release();
      await sleep(5);
    }
    await p;
    expect(peak).toBe(3);
  });

  it("a Stop while a hand-off waits in the queue does not leave it holding a place", async () => {
    stubHandOffs([["a1", "a2", "a3", "a4"]]);
    const c = mk();
    const ac = new AbortController();
    const p = c.sendTurn(MSGS, { thread: "A", onApproval: async () => true, signal: ac.signal } as never).catch((e) => e);
    await until(() => nestedStarted.length >= 3);
    ac.abort();
    await p;
    // the page may start a new turn with hand-offs: the places of the stopped turn are free again
    for (const n of nestedOpen.splice(0)) n.release();
    stubHandOffs([["z1"]]);
    const q = run(c, "Z");
    await until(() => nestedStarted.length === 1);
    nestedOpen[0]!.release();
    await q;
    expect(answerOf("z1")).toMatchObject({ content: "finished z1" });
  });
});

// ------------------------------------------------------------------ busy
describe("busy and not reachable", () => {
  // The held streams are real attach streams: the client counts what it has open to the bridge.
  async function holdStreams(c: ClaudeCodeClient, n: number, open: ReadableStreamDefaultController<Uint8Array>[]) {
    const stops: AbortController[] = [];
    for (let i = 0; i < n; i++) {
      const ac = new AbortController();
      stops.push(ac);
      void c.attachTurn(`turn-${i}-abcdefgh`, { onEvent: () => undefined, signal: ac.signal } as never).done.catch(() => undefined);
    }
    await until(() => open.length >= n);
    return stops;
  }
  function bridgeThatHoldsStreams() {
    const open: ReadableStreamDefaultController<Uint8Array>[] = [];
    let down = false;
    vi.stubGlobal("fetch", async (url: string) => {
      const u = String(url);
      if (u.includes("/events?")) return new Response(new ReadableStream<Uint8Array>({ start: (c) => void open.push(c) }), { status: 200, headers: { "content-type": "text/event-stream" } });
      if (down) throw new TypeError("Failed to fetch");
      return json(200, { ok: true });
    });
    return { open, fail: () => void (down = true) };
  }

  it.each([[5], [6]])("hello fails with %i connections held by this page: the busy text, status 0", async (held) => {
    const b = bridgeThatHoldsStreams();
    const c = mk();
    const stops = await holdStreams(c, held, b.open);
    b.fail();
    const e = (await c.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e).toBeInstanceOf(ClaudeCodeBridgeError);
    expect(e.status).toBe(0);
    expect(e.message).toBe(BUSY);
    expect(e.message.startsWith("The Claude Code bridge is not reachable")).toBe(false);
    for (const s of stops) s.abort();
  });

  it("hello fails with 4 held: the not-running text, now also naming other tabs; its first words are unchanged", async () => {
    const b = bridgeThatHoldsStreams();
    const c = mk({ startCommand: "node ~/bridge.mjs" });
    const stops = await holdStreams(c, 4, b.open);
    b.fail();
    const e = (await c.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e.status).toBe(0);
    expect(e.message.startsWith("The Claude Code bridge is not reachable on this computer. Start it in Terminal with: node ~/bridge.mjs")).toBe(true);
    expect(e.message).toContain(OTHER_TABS);
    for (const s of stops) s.abort();
  });

  it("no start command: the short text, with the other-tabs sentence", async () => {
    stubHandOffs([]);
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const c = mk();
    const e = (await c.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e.message.startsWith("The Claude Code bridge is not reachable on this computer. Start it with the command shown under Connect > Claude Code.")).toBe(true);
    expect(e.message).toContain(OTHER_TABS);
  });

  it("a held stream that ended no longer counts", async () => {
    const b = bridgeThatHoldsStreams();
    const c = mk();
    const stops = await holdStreams(c, 5, b.open);
    for (const ctl of b.open.splice(0)) ctl.close();
    for (const s of stops) s.abort();
    await sleep(60);
    b.fail();
    const e = (await c.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e.message).not.toBe(BUSY);
    expect(e.message).toContain(OTHER_TABS);
  });
});

// ------------------------------------------------------------------ the visible wait
describe("a wait for a free connection is shown, never cut", () => {
  it("a fetch held over 5 s: the status once, cleared when the answer comes, and the request is never aborted", async () => {
    vi.useFakeTimers();
    const seen: { waiting: boolean; text: string }[] = [];
    let release!: (r: Response) => void;
    let seenInit: RequestInit | undefined;
    vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
      if (!String(url).endsWith("/v1/hello")) return Promise.resolve(json(200, {}));
      seenInit = init;
      return new Promise<Response>((r) => void (release = r));
    });
    const c = mk({ onBridgeWait: (s: { waiting: boolean; text: string }) => seen.push({ ...s }) });
    const info = c.bridgeInfo();
    await vi.advanceTimersByTimeAsync(4900);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(seen).toEqual([{ waiting: true, text: WAIT_TEXT }]);
    await vi.advanceTimersByTimeAsync(60_000); // a long wait: still once, still no abort
    expect(seen).toHaveLength(1);
    expect(seenInit?.signal?.aborted ?? false).toBe(false);
    release(json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.11" }));
    const got = await info;
    expect(got.reachable).toBe(true);
    expect(seen).toEqual([{ waiting: true, text: WAIT_TEXT }, { waiting: false, text: "" }]);
  });

  it("an answer inside 5 s shows nothing", async () => {
    vi.useFakeTimers();
    const seen: unknown[] = [];
    vi.stubGlobal("fetch", async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.11" }));
    const c = mk({ onBridgeWait: (s: unknown) => seen.push(s) });
    await c.bridgeInfo();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual([]);
  });

  it("a tool-result post that waits 20 s is still sent once and goes through; the status clears", async () => {
    vi.useFakeTimers();
    stubHandOffs([]);
    const seen: { waiting: boolean }[] = [];
    const inner = globalThis.fetch;
    let gate!: () => void;
    const gated = new Promise<void>((r) => void (gate = r));
    let resultPosts = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (String(url) === `${BRIDGE}/v1/tool-result`) {
        resultPosts++;
        await gated;
        return json(200, { ok: true });
      }
      if (String(url) === TOOL_URL) return json(200, { result: JSON.stringify({ ok: true }) });
      if (String(url) === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "m" }]]);
      return (inner as typeof fetch)(url, init);
    });
    const c = mk({ onBridgeWait: (s: { waiting: boolean }) => seen.push({ waiting: s.waiting }) });
    const p = run(c, "A");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen).toEqual([{ waiting: true }]);
    expect(resultPosts).toBe(1);
    gate();
    await vi.advanceTimersByTimeAsync(100);
    await p;
    expect(seen).toEqual([{ waiting: true }, { waiting: false }]);
    expect(resultPosts).toBe(1);
  });
});

// ------------------------------------------------------------------ limits forwarded
describe("the turn's limits go on to the model", () => {
  const LEFT = { handoffsLeft: 2, roundsLeft: 41, warning: "Only 2 hand-offs are left on this turn." };
  it("hop_done with the three fields: they are in the answer the router gets, beside the hand-off's own", async () => {
    stubHandOffs([["a1"]]);
    hopDoneReply = () => json(200, { result: JSON.stringify(LEFT) });
    const c = mk();
    const p = run(c, "A");
    await until(() => nestedOpen.length === 1);
    nestedOpen[0]!.release();
    await p;
    expect(answerOf("a1")).toEqual({ done: true, n: "a1", content: "finished a1", ...LEFT });
  });
  it("only the fields that came are added; a field of the wrong kind is dropped", async () => {
    stubHandOffs([["a1"]]);
    hopDoneReply = () => json(200, { result: JSON.stringify({ handoffsLeft: 0, roundsLeft: "many", warning: 5, cut: false, other: "x" }) });
    const c = mk();
    const p = run(c, "A");
    await until(() => nestedOpen.length === 1);
    nestedOpen[0]!.release();
    await p;
    expect(answerOf("a1")).toEqual({ done: true, n: "a1", content: "finished a1", handoffsLeft: 0 });
  });
  it("hop_done without them (an older platform): the answer is as before", async () => {
    stubHandOffs([["a1"]]);
    const c = mk();
    const p = run(c, "A");
    await until(() => nestedOpen.length === 1);
    nestedOpen[0]!.release();
    await p;
    expect(answerOf("a1")).toEqual({ done: true, n: "a1", content: "finished a1" });
  });
  it("hop_done that is not JSON or fails: the answer is as before", async () => {
    stubHandOffs([["a1"]]);
    hopDoneReply = () => new Response("nope", { status: 502 });
    const c = mk();
    const p = run(c, "A");
    await until(() => nestedOpen.length === 1);
    nestedOpen[0]!.release();
    await p;
    expect(answerOf("a1")).toEqual({ done: true, n: "a1", content: "finished a1" });
  });
});

// ------------------------------------------------------------------ a limit answer with part/why/reason
describe("a limit answer with part, why and reason", () => {
  it("reaches the model word for word; the turn goes on", async () => {
    const limit = { error: "this turn has used all its tool rounds", next: "tell the person what you did, and stop", part: "rounds", why: "A turn may use 60 tool rounds.", reason: "rounds-spent" };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const u = String(url);
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      if (u === CONTEXT_URL) return json(200, { system: "s", tools: [TOOL("list_vaults")] });
      if (u === `${BRIDGE}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.11" });
      if (u === TOOL_URL) return json(200, { result: JSON.stringify(limit) });
      if (u === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "m" }]]);
      if (u === `${BRIDGE}/v1/tool-result`) {
        posts.push({ path: "/v1/tool-result", body: body! });
        return json(200, { ok: true });
      }
      return json(200, { ok: true });
    });
    posts = [];
    const events: ClaudeCodeStreamEvent[] = [];
    const reply = await run(mk(), "A", events);
    expect(reply.content).toBe("done");
    expect(JSON.parse(String(posts[0]!.body.result))).toEqual(limit);
    expect(posts[0]!.body.isError).toBe(true);
    expect(reply.budgetSpent).toBe(true); // the roll-on signal is unchanged: the page may send "continue"
  });
});

beforeEach(() => {
  posts = [];
});
