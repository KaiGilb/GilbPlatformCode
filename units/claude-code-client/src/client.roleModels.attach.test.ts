// @vitest-environment node
// Client 0.4.10: `roleModels` also on attachTurn, and kept by the automatic re-attach of a live turn sendTurn started. MOCK: a stub bridge scripts the frames.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, type ClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const STUB = "http://127.0.0.1:47999";
const PRINCIPAL = "https://p.example/base";
const TID = "t1";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T, ms = 8000): Promise<NonNullable<T>> => {
  for (let i = 0; i < ms / 15; i++) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};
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
const fr = (seq: number | undefined, event: string, d: unknown) => `${seq !== undefined ? `id: ${seq}\n` : ""}event: ${event}\ndata: ${JSON.stringify(d)}\n\n`;
const msg = (content: string) => ({ role: "assistant", content, model: "m" });
const STARTED = { turnId: TID, startedAt: "2026-12-01T10:00:00.000Z", mode: "code", project: null };
const hopOf = (role: string) => ({ id: "h1", via: "run_named_role", role, task: "do it", system: `You are ${role}.`, tools: HOP_TOOLS, answer: { role } });
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, clear: () => m.clear(), get length() { return m.size; } } as Storage;
}

let calls: { url: string; body: Record<string, any> | null }[];
let events: ClaudeCodeStreamEvent[];
let client: ClaudeCodeClient;
let eventsRoute: () => Response;
let turnRoute: (() => Response) | undefined;
let principalHash = "";

beforeEach(async () => {
  calls = [];
  events = [];
  HOP_TOOLS = [];
  turnRoute = undefined;
  principalHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PRINCIPAL)))].map((x) => x.toString(16).padStart(2, "0")).join("");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
    if (url === `${STUB}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "b", codeTurns: true, workspace: true, liveTurns: true, toolClaims: true });
    if (url === `${STUB}/v1/tool-claim`) return json(200, { toolContext: { principal: PRINCIPAL, fields: { turnId: "plat-turn" }, userText: "go" }, texts: ["go"] });
    if (url === TOOL_URL) return json(200, { result: "", hop: hopOf(ROLE) });
    if (url === `${STUB}/v1/tool-result`) return json(200, { ok: true });
    if (url === `${STUB}/v1/turn`) {
      if (body?.parentTurnId !== undefined) return new Response(fr(undefined, "start", { ok: true, turnId: "n1" }) + fr(undefined, "message", msg("inner done")), { status: 200 });
      return turnRoute!();
    }
    if (url.startsWith(`${STUB}/v1/turns/${TID}/events`)) return eventsRoute();
    throw new Error(`unexpected ${url}`);
  });
  client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: STUB, getAuthHeaders: async () => ({}), storage: memoryStorage() });
  client.save("s3cret");
});
afterEach(() => vi.unstubAllGlobals());
let ROLE = "Agent.Writing";
let HOP_TOOLS: unknown[] = [];
const nested = () => calls.filter((c) => c.url === `${STUB}/v1/turn` && c.body?.parentTurnId !== undefined).map((c) => c.body!);
const askRole = fr(2, "tool_request", { id: "c1", name: "run_named_role", arguments: "{}" });

describe("attachTurn with roleModels", () => {
  const attach = async (extra: Record<string, unknown>) => {
    const feed = controlled();
    eventsRoute = () => feed.res;
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e: ClaudeCodeStreamEvent) => events.push(e), ...extra } as never);
    feed.push(fr(undefined, "tool_principal", { principalHash }) + fr(1, "turn_started", STARTED) + askRole);
    await until(() => nested().length === 1);
    feed.push(fr(3, "turn_end", { code: 0, signal: null, reason: "finished" }));
    feed.end();
    await a.done;
  };
  it("an attached live turn: a hand-off whose role is in the map carries the model", async () => {
    ROLE = "Agent.Writing";
    await attach({ roleModels: { "Agent.Writing": "fable" } });
    expect(nested()[0]).toEqual({ prompt: "do it", system: "You are Agent.Writing.", tools: [], parentTurnId: TID, parentCallId: "c1", approvals: 1, model: "fable" });
  });
  it("without the map, or with no entry for the role: the nested body is today's", async () => {
    ROLE = "Agent.Writing";
    const today = { prompt: "do it", system: "You are Agent.Writing.", tools: [], parentTurnId: TID, parentCallId: "c1", approvals: 1 };
    await attach({});
    expect(JSON.stringify(nested()[0])).toBe(JSON.stringify(today));
    calls = [];
    client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: STUB, getAuthHeaders: async () => ({}), storage: memoryStorage() }); // a page that has not seen call c1
    client.save("s3cret");
    await attach({ roleModels: { "Agent.Other": "haiku" } });
    expect(JSON.stringify(nested()[0])).toBe(JSON.stringify(today));
  });
  it("a bad map throws the 400 before any request", () => {
    eventsRoute = () => controlled().res;
    for (const [roleModels, message] of [["x", "roleModels must be an object of role names and models."], [{ "1a": "opus" }, "A role name in roleModels is not valid."], [{ "Agent.W": "gpt-9" }, "That model is not allowed."], [Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`A${i}`, "opus"])), "roleModels has too many entries (at most 32)."]] as [unknown, string][]) {
      expect(() => client.attachTurn(TID, { thread: "t", onEvent: () => undefined, roleModels } as never)).toThrowError(expect.objectContaining({ status: 400, message }));
    }
    expect(calls).toEqual([]);
  });
});

describe("the automatic re-attach of a live turn sendTurn started", () => {
  it("keeps the roleModels: a hand-off asked after the dropped stream carries the model", async () => {
    ROLE = "Agent.Writing";
    const post = controlled();
    turnRoute = () => post.res;
    const feed = controlled();
    eventsRoute = () => feed.res;
    const p = client.sendTurn([{ role: "user", content: "go" }], { thread: "t", mode: "code", live: true, roleModels: { "Agent.Writing": "fable" }, onEvent: (e) => events.push(e) });
    post.push(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("first")));
    expect((await p).content).toBe("first");
    post.fail();
    feed.push(fr(4, "tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }));
    await until(() => nested().length === 1, 10000);
    expect(nested()[0]!.model).toBe("fable");
    feed.push(fr(5, "turn_end", { code: 0, signal: null, reason: "finished" }));
    feed.end();
    await until(() => events.some((e) => e.event === "turn_end"), 5000);
  });
  it("W1: after the re-attach, a hand-off whose tools write ontology runs on opus, whatever roleModels says", async () => {
    ROLE = "Agent.Concept";
    HOP_TOOLS = [{ name: "mint_term" }];
    const post = controlled();
    turnRoute = () => post.res;
    const feed = controlled();
    eventsRoute = () => feed.res;
    const p = client.sendTurn([{ role: "user", content: "go" }], { thread: "t", mode: "code", live: true, roleModels: { "Agent.Concept": "haiku" }, onEvent: (e) => events.push(e) });
    post.push(fr(1, "turn_started", STARTED) + fr(2, "start", { ok: true, turnId: TID }) + fr(3, "message", msg("first")));
    await p;
    post.fail();
    feed.push(fr(4, "tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }));
    await until(() => nested().length === 1, 10000);
    expect(nested()[0]!.model).toBe("opus");
    feed.push(fr(5, "turn_end", { code: 0, signal: null, reason: "finished" }));
    feed.end();
    await until(() => events.some((e) => e.event === "turn_end"), 5000);
  });
  it("W1: an attachTurn page too", async () => {
    ROLE = "Agent.Concept";
    HOP_TOOLS = [{ name: "change_term" }];
    const feed = controlled();
    eventsRoute = () => feed.res;
    const a = client.attachTurn(TID, { thread: "t", onEvent: (e: ClaudeCodeStreamEvent) => events.push(e), roleModels: { "Agent.Concept": "haiku" } } as never);
    feed.push(fr(undefined, "tool_principal", { principalHash }) + fr(1, "turn_started", STARTED) + askRole);
    await until(() => nested().length === 1);
    expect(nested()[0]!.model).toBe("opus");
    feed.push(fr(3, "turn_end", { code: 0, signal: null, reason: "finished" }));
    feed.end();
    await a.done;
  });
});
