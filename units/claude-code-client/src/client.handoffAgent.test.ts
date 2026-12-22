// Client 0.6.6 / bridge 0.10.10: a Codex code hand-off's events name its agent (`data.agent`), and its answer or error names the files it changed
// (`data.filesChanged`). The page reads `hop`, `agent` at the top level of an event and the files as `data`. A stubbed bridge and platform; no network.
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
/** A frame is [event, data] or [event, data, seq]; the seq becomes the SSE `id:`. */
type Frame = [string, unknown] | [string, unknown, number];
const sse = (events: Frame[]) =>
  new Response(events.map(([e, d, n]) => `${n === undefined ? "" : `id: ${n}\n`}event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

beforeEach(() => {
  client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  client.save("s3cret");
});
afterEach(() => vi.unstubAllGlobals());

const FILES = { added: ["a.ts"], changed: ["b.ts"], removed: [], addedCount: 1, changedCount: 1, removedCount: 0, truncated: false };
const ACTIVITY = { tool: "Bash", summary: "ls" };
const TOOL_ERROR = { tool: "Bash", summary: "ls", text: "boom" };
const ANSWER = { role: "assistant", content: "nested done", model: "m" };
const PARENT_ANSWER: Frame = ["message", { role: "assistant", content: "parent done", model: "m", sessionId: "11111111-2222-4333-8444-555555555555" }];

/** The person's turn t1 calls run_named_role once; its hand-off is turn t2 and streams `nested`. */
function setup(nested: Frame[], own: Frame[] = []) {
  const calls: { url: string; body: Record<string, any> | null; raw: string }[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const raw = typeof init?.body === "string" ? init.body : "";
    const body = raw ? (JSON.parse(raw) as Record<string, any>) : null;
    calls.push({ url, body, raw });
    if (url === CONTEXT_URL) return json(200, { system: "You are the agent.", tools: [] });
    if (url === `${BRIDGE}/v1/turn`) {
      if (body?.parentTurnId !== undefined) return sse([["start", { ok: true, turnId: "t2" }], ...nested]);
      return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ...own, PARENT_ANSWER]);
    }
    if (url === TOOL_URL) {
      if (body?.name === "run_named_role") return json(200, { hop: { id: "h1", via: "run_named_role", role: "Agent.Coder", task: "do it", system: "You are Agent.Coder.", tools: [], answer: { role: "Agent.Coder" } } });
      return json(200, { result: "{}" });
    }
    return json(200, { ok: true });
  });
  return calls;
}

async function run(onEvent?: (e: ClaudeCodeStreamEvent) => void) {
  const evs: ClaudeCodeStreamEvent[] = [];
  const out = await client.sendTurn([{ role: "user", content: "hi" }], { thread: "T", mode: "code", onEvent: (e: ClaudeCodeStreamEvent) => { evs.push(e); onEvent?.(e); } } as never);
  return { out, evs };
}
const only = (evs: ClaudeCodeStreamEvent[], name: string) => evs.filter((e) => e.event === name);
/** What the hand-off answered the person's own turn: the body posted to /v1/tool-result for the hand-off call. */
const handoffResult = (calls: { url: string; body: Record<string, any> | null }[]) => {
  const c = calls.find((x) => x.url === `${BRIDGE}/v1/tool-result` && x.body?.id === "c1")!;
  return { isError: c.body!.isError as boolean, result: JSON.parse(c.body!.result as string) as Record<string, unknown> };
};

describe("a hand-off's agent name and changed files (0.6.6)", () => {
  it("activity and tool_error carry hop and agent", async () => {
    setup([["activity", { ...ACTIVITY, agent: "coder-1" }], ["tool_error", { ...TOOL_ERROR, agent: "coder-1" }], ["message", ANSWER]]);
    const { evs } = await run();
    expect(only(evs, "code_activity")).toEqual([{ event: "code_activity", data: ACTIVITY, hop: true, agent: "coder-1" }]);
    expect(only(evs, "code_tool_error")).toEqual([{ event: "code_tool_error", data: TOOL_ERROR, hop: true, agent: "coder-1" }]);
  });

  it("with no agent from the bridge (or an empty or non-string one) the events are as before: no agent key", async () => {
    for (const extra of [{}, { agent: "" }, { agent: 7 }, { agent: null }]) {
      setup([["activity", { ...ACTIVITY, ...extra }], ["tool_error", { ...TOOL_ERROR, ...extra }], ["message", ANSWER]]);
      const { evs } = await run();
      expect(only(evs, "code_activity")).toStrictEqual([{ event: "code_activity", data: ACTIVITY, hop: true }]);
      expect(only(evs, "code_tool_error")).toStrictEqual([{ event: "code_tool_error", data: TOOL_ERROR, hop: true }]);
    }
  });

  it("a hand-off's message with filesChanged gives exactly one files_changed, before the answer is returned", async () => {
    const calls = setup([["message", { ...ANSWER, agent: "coder-1", filesChanged: FILES }]]);
    const order: string[] = [];
    const { evs } = await run((e) => { if (e.event === "files_changed") order.push(calls.some((c) => c.url === `${BRIDGE}/v1/tool-result`) ? "after" : "before"); });
    expect(only(evs, "files_changed")).toStrictEqual([{ event: "files_changed", data: FILES, hop: true, agent: "coder-1" }]);
    expect(order).toEqual(["before"]);
    expect(handoffResult(calls)).toEqual({ isError: false, result: { role: "Agent.Coder", content: "nested done" } });
  });

  it("a hand-off's error with filesChanged gives exactly one files_changed, and the error is still handled", async () => {
    const calls = setup([["error", { message: "Codex stopped.", agent: "coder-1", filesChanged: FILES }]]);
    const { evs } = await run();
    expect(only(evs, "files_changed")).toStrictEqual([{ event: "files_changed", data: FILES, hop: true, agent: "coder-1" }]);
    expect(handoffResult(calls)).toMatchObject({ isError: true, result: { reason: "Codex stopped." } });
  });

  it("filesChanged without an agent is passed with no agent key", async () => {
    setup([["message", { ...ANSWER, filesChanged: FILES }]]);
    const { evs } = await run();
    expect(only(evs, "files_changed")).toStrictEqual([{ event: "files_changed", data: FILES, hop: true }]);
  });

  it("a malformed filesChanged emits nothing and the answer still arrives", async () => {
    const { added: _a, ...missingList } = FILES;
    for (const filesChanged of [{ ...FILES, addedCount: "1" }, missingList, null, [FILES], [], "x"]) {
      const calls = setup([["message", { ...ANSWER, agent: "coder-1", filesChanged }]]);
      const { out, evs } = await run();
      expect(only(evs, "files_changed")).toEqual([]);
      expect(out.content).toBe("parent done");
      expect(handoffResult(calls)).toEqual({ isError: false, result: { role: "Agent.Coder", content: "nested done" } });
    }
  });

  it("the person's own turn: filesChanged and agent in its frames change nothing", async () => {
    const own: Frame[] = [["activity", { ...ACTIVITY, agent: "x" }], ["tool_error", { ...TOOL_ERROR, agent: "x" }], ["files_changed", { ...FILES, agent: "x" }]];
    // The hand-off itself sends nothing of interest, so every event below is the person's own turn's.
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
      if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ...own, ["message", { ...ANSWER, content: "parent done", agent: "x", filesChanged: FILES }]]);
      return json(200, { ok: true });
    });
    const { out, evs } = await run();
    expect(out.content).toBe("parent done");
    expect(only(evs, "code_activity")).toStrictEqual([{ event: "code_activity", data: ACTIVITY }]);
    expect(only(evs, "code_tool_error")).toStrictEqual([{ event: "code_tool_error", data: TOOL_ERROR }]);
    expect(only(evs, "files_changed")).toStrictEqual([{ event: "files_changed", data: FILES }]);
  });

  it("a replayed frame (same seq) does not emit files_changed twice", async () => {
    setup([["error", { message: "one", filesChanged: FILES }, 5], ["error", { message: "one", filesChanged: FILES }, 5], ["message", ANSWER, 6]]);
    const { evs } = await run();
    expect(only(evs, "files_changed")).toHaveLength(1);
  });

  it("an agent of 10,000 characters is cut to 200; \"-\" passes through", async () => {
    setup([["activity", { ...ACTIVITY, agent: "a".repeat(10_000) }], ["message", { ...ANSWER, agent: "-", filesChanged: FILES }]]);
    const { evs } = await run();
    expect((only(evs, "code_activity")[0] as { agent?: string }).agent).toBe("a".repeat(200));
    expect((only(evs, "files_changed")[0] as { agent?: string }).agent).toBe("-");
  });

  it("a hand-off's tool_start and tool carry the agent its tool_request named; with none they have no agent key", async () => {
    setup([["tool_request", { id: "n1", name: "read_record", arguments: "{}", agent: "coder-1" }], ["message", ANSWER]]);
    let { evs } = await run();
    const nested = evs.filter((e) => (e.event === "tool_start" || e.event === "tool") && (e as { hop?: true }).hop === true);
    expect(nested.map((e) => [e.event, (e as { agent?: string }).agent])).toEqual([["tool_start", "coder-1"], ["tool", "coder-1"]]);
    // The call that asked for the hand-off is the person's own: no agent.
    for (const e of evs.filter((x) => (x.event === "tool_start" || x.event === "tool") && (x as { hop?: true }).hop !== true)) expect(e).not.toHaveProperty("agent");
    setup([["tool_request", { id: "n1", name: "read_record", arguments: "{}" }], ["message", ANSWER]]);
    ({ evs } = await run());
    for (const e of evs.filter((x) => x.event === "tool_start" || x.event === "tool")) expect(e).not.toHaveProperty("agent");
  });

  it("neither the agent nor the files are sent back to the bridge or the platform", async () => {
    const calls = setup([
      ["tool_request", { id: "n1", name: "read_record", arguments: "{}", agent: "SECRETAGENT" }],
      ["message", { ...ANSWER, agent: "SECRETAGENT", filesChanged: { ...FILES, added: ["SECRETFILE"] } }],
    ]);
    await run();
    for (const c of calls) {
      expect(c.raw).not.toContain("SECRETAGENT");
      expect(c.raw).not.toContain("SECRETFILE");
    }
  });

  it("a handler that throws on files_changed ends the hand-off as a throw on code_activity does", async () => {
    const throwOn = (name: string) => (e: ClaudeCodeStreamEvent) => { if (e.event === name) throw new Error("handler boom"); };
    const results = [];
    for (const [name, frames] of [
      ["code_activity", [["activity", ACTIVITY], ["message", ANSWER]]],
      ["files_changed", [["message", { ...ANSWER, filesChanged: FILES }]]],
      ["files_changed", [["error", { message: "Codex stopped.", filesChanged: FILES }]]],
    ] as [string, Frame[]][]) {
      const calls = setup(frames);
      const { out } = await run(throwOn(name));
      expect(out.content).toBe("parent done");
      results.push(handoffResult(calls));
    }
    expect(results[0]!.isError).toBe(true);
    expect(results[0]!.result.reason).toBe("handler boom");
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });
});
