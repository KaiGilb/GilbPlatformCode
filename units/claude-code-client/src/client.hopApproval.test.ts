// Client 0.6.4 / bridge 0.10.6: a hand-off of a code turn runs with its turn's local tools, so its nested turn may ask the person.
// The question is relayed like the person's own turn's, answered to the HAND-OFF's turn id, and marked as the hand-off's. A stubbed bridge and platform; no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const PLATFORM = "https://platform.example.test";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const BRIDGE = "http://127.0.0.1:47821";
const PRINCIPAL = "https://pelleparafin.example.test/base";
const getAuthHeaders = vi.fn(async () => ({ authorization: "DPoP tok", dpop: "p" }));
let client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders });
let fetchMock: ReturnType<typeof vi.fn>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

beforeEach(() => {
  client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  client.save("s3cret");
});
afterEach(() => vi.unstubAllGlobals());

const ASK = (id = "aaaaaaaaaaaaaaaa", extra: Record<string, unknown> = {}): [string, unknown] => ["approval_request", { id, tool: "Bash", summary: "ls", detail: "List files", ...extra }];
const NESTED_ANSWER: [string, unknown] = ["message", { role: "assistant", content: "nested done", model: "m" }];
const PARENT_ANSWER: [string, unknown] = ["message", { role: "assistant", content: "parent done", model: "m", sessionId: "11111111-2222-4333-8444-555555555555" }];

/** The page's bridge: turn t1 (the person's, code) calls run_named_role once; its hand-off is turn t2 and streams `nested`. */
function setup(nested: [string, unknown][]) {
  const calls: { url: string; body: Record<string, any> | null }[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, any>) : null;
    calls.push({ url, body });
    if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
    if (url === `${BRIDGE}/v1/turn`) {
      if (body?.parentTurnId !== undefined) return sse([["start", { ok: true, turnId: "t2" }], ...nested]);
      return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], PARENT_ANSWER]);
    }
    if (url === TOOL_URL) return json(200, { hop: { id: "h1", via: "run_named_role", role: "Agent.Coder", task: "do it", system: "You are Agent.Coder.", tools: [], answer: { role: "Agent.Coder" } } });
    if (url === `${BRIDGE}/v1/approval`) return json(200, { ok: true });
    return json(200, { ok: true });
  });
  return calls;
}
const run = (extra: Record<string, unknown>) => client.sendTurn([{ role: "user", content: "hi" }], { thread: "T", mode: "code", approval: "each-write", ...extra } as never);
const approvalPosts = (calls: { url: string; body: Record<string, any> | null }[]) => calls.filter((c) => c.url === `${BRIDGE}/v1/approval`).map((c) => c.body);

describe("a hand-off's nested turn", () => {
  it("a plain hand-off says approvals: 1; its other fields are as before", async () => {
    const calls = setup([NESTED_ANSWER]);
    await run({});
    const nested = calls.filter((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId !== undefined)[0]!.body!;
    expect(nested).toMatchObject({ prompt: "do it", system: "You are Agent.Coder.", parentTurnId: "t1", approvals: 1 });
    expect(nested).not.toHaveProperty("mode");
    expect(nested).not.toHaveProperty("approval");
    expect(nested).not.toHaveProperty("web");
  });

  it("a question of the hand-off reaches onApproval (marked, with the agent's role) and an allow is posted with the HAND-OFF's turn id", async () => {
    const calls = setup([ASK(), NESTED_ANSWER]);
    const onApproval = vi.fn(async () => true);
    const evs: ClaudeCodeStreamEvent[] = [];
    const out = await run({ onApproval, onEvent: (e: ClaudeCodeStreamEvent) => evs.push(e) });
    expect(out.content).toBe("parent done");
    expect(onApproval).toHaveBeenCalledTimes(1);
    expect(onApproval).toHaveBeenCalledWith({ id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files", hop: true, role: "Agent.Coder" });
    expect(evs).toContainEqual({ event: "approval_request", data: { id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files", hop: true, role: "Agent.Coder" }, hop: true });
    expect(approvalPosts(calls)).toEqual([{ turnId: "t2", id: "aaaaaaaaaaaaaaaa", allow: true }]); // t2, never the person's t1
  });

  it("a 'no' (false, a throw, or no onApproval) is posted as deny with the hand-off's turn id", async () => {
    for (const onApproval of [async () => false, async () => { throw new Error("boom"); }, undefined]) {
      const calls = setup([ASK(), NESTED_ANSWER]);
      await run(onApproval ? { onApproval } : {});
      expect(approvalPosts(calls)).toEqual([{ turnId: "t2", id: "aaaaaaaaaaaaaaaa", allow: false }]);
    }
  });

  it("the scope the page chooses goes back for a scope the bridge offered", async () => {
    const calls = setup([ASK("bbbbbbbbbbbbbbbb", { tool: "WebFetch", scopes: ["once", "turn"] }), NESTED_ANSWER]);
    await run({ onApproval: async () => ({ allow: true, scope: "turn" }) });
    expect(approvalPosts(calls)).toEqual([{ turnId: "t2", id: "bbbbbbbbbbbbbbbb", allow: true, scope: "turn" }]);
  });

  it("approval_done closes the question: a handler still waiting is let go and nothing is posted for it", async () => {
    const calls = setup([ASK(), ["approval_done", { id: "aaaaaaaaaaaaaaaa", allow: false }], NESTED_ANSWER]);
    const evs: ClaudeCodeStreamEvent[] = [];
    const onApproval = vi.fn(() => new Promise<boolean>(() => undefined)); // the person never answers
    const out = await run({ onApproval, onEvent: (e: ClaudeCodeStreamEvent) => evs.push(e) });
    expect(out.content).toBe("parent done");
    expect(onApproval).toHaveBeenCalledTimes(1);
    expect(evs).toContainEqual({ event: "approval_done", data: { id: "aaaaaaaaaaaaaaaa", allow: false }, hop: true });
    expect(approvalPosts(calls)).toEqual([]);
  });

  it("a malformed question (a tool name that is not valid) with a usable id is denied at once, and onApproval is never asked", async () => {
    const calls = setup([ASK("cccccccccccccccc", { tool: "not a tool!" }), NESTED_ANSWER]);
    const onApproval = vi.fn(async () => true);
    const evs: ClaudeCodeStreamEvent[] = [];
    await run({ onApproval, onEvent: (e: ClaudeCodeStreamEvent) => evs.push(e) });
    expect(onApproval).not.toHaveBeenCalled();
    expect(evs.some((e) => e.event === "approval_request")).toBe(false);
    expect(approvalPosts(calls)).toEqual([{ turnId: "t2", id: "cccccccccccccccc", allow: false }]);
  });

  it("the person's own turn's questions are unchanged: no hop mark, no role", async () => {
    const calls: { url: string; body: Record<string, any> | null }[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
      if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ASK(), PARENT_ANSWER]);
      return json(200, { ok: true });
    });
    const onApproval = vi.fn(async () => true);
    await run({ onApproval });
    expect(onApproval).toHaveBeenCalledWith({ id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files" });
    expect(approvalPosts(calls)).toEqual([{ turnId: "t1", id: "aaaaaaaaaaaaaaaa", allow: true }]);
  });
});
