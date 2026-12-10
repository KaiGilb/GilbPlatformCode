// Bridge 0.5.9 / client 0.4.10: a model for each kind of job (coding, writing, reading): the hello's `options.helpers`, the `helpers` turn option, the reply's `helpers` and `helpersRan`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, HELPER_KINDS, HELPER_AGENTS } from "./client";

const PLATFORM = "https://platform.example.test";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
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

const ALL = ["opus", "sonnet", "haiku", "fable"];
const HELLO_OPTIONS = { models: ALL, efforts: ["low"], delegateCoding: true, helpers: { coding: ALL, writing: ALL, reading: ALL } };
/** A bridge that answers hello with `options` (or nothing at all when `hello` is null: unreachable), the context, and a turn whose message is `message`. */
const bridge = (opts: { options?: unknown; hello?: "down" | "ok"; message?: Record<string, unknown> } = {}) => {
  const calls: { url: string; init: RequestInit }[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
    if (url === `${BRIDGE}/v1/hello`) {
      if (opts.hello === "down") throw new TypeError("connection refused");
      return json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.9", codeTurns: true, workspace: true, options: "options" in opts ? opts.options : HELLO_OPTIONS });
    }
    if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m", ...(opts.message ?? {}) }]]);
    throw new Error(`unexpected ${url}`);
  });
  return calls;
};
const turnBody = (calls: { url: string; init: RequestInit }[]) => JSON.parse(String(calls.find((c) => c.url === `${BRIDGE}/v1/turn`)!.init.body)) as Record<string, unknown>;
const U = [{ role: "user" as const, content: "hi" }];

describe("the hello's options.helpers", () => {
  it("is kept when all three kinds list models, each cut to the models the client would send", async () => {
    bridge({ options: { ...HELLO_OPTIONS, helpers: { coding: ["opus", "gpt-9", "claude-opus-5-5", 5], writing: ["haiku"], reading: [] } } });
    const info = await client.bridgeInfo();
    expect(info.options?.helpers).toEqual({ coding: ["opus", "claude-opus-5-5"], writing: ["haiku"], reading: [] });
  });
  it("is absent when it is missing, not an object, or lacks a kind or has a list that is not an array; the rest of the options parse as before", async () => {
    for (const helpers of [undefined, null, "x", [], 5, { coding: ALL, writing: ALL }, { coding: ALL, writing: ALL, reading: "opus" }]) {
      bridge({ options: { ...HELLO_OPTIONS, helpers } });
      const info = await client.bridgeInfo();
      expect(info.options, JSON.stringify(helpers)).toMatchObject({ models: ALL, delegateCoding: true });
      expect(info.options).not.toHaveProperty("helpers");
    }
  });
  it("exports the kind names", () => {
    expect([...HELPER_KINDS]).toEqual(["coding", "writing", "reading"]);
    expect([...HELPER_AGENTS]).toEqual(["coder", "writer", "reader"]);
  });
});

describe("helpers on sendTurn", () => {
  it("a chat turn sends writing and reading; a code turn sends all three; the map is sent in the order of the kinds", async () => {
    let calls = bridge();
    await client.sendTurn(U, { thread: "T", helpers: { reading: "haiku", writing: "opus" } });
    expect(Object.keys(turnBody(calls).helpers as object)).toEqual(["writing", "reading"]);
    expect(turnBody(calls).helpers).toEqual({ writing: "opus", reading: "haiku" });
    calls = bridge();
    await client.sendTurn(U, { thread: "T", mode: "code", helpers: { reading: "claude-sonnet-4.5", coding: "fable", writing: "sonnet" } });
    expect(turnBody(calls)).toMatchObject({ mode: "code", helpers: { coding: "fable", writing: "sonnet", reading: "claude-sonnet-4.5" } });
  });
  it("no helpers, or an empty map, sends no `helpers` and asks the bridge nothing more", async () => {
    let calls = bridge();
    await client.sendTurn(U, { thread: "T" });
    expect(turnBody(calls)).not.toHaveProperty("helpers");
    expect(calls.some((c) => c.url.endsWith("/v1/hello"))).toBe(false);
    calls = bridge();
    await client.sendTurn(U, { thread: "T", helpers: {} });
    expect(turnBody(calls)).not.toHaveProperty("helpers");
    expect(calls.some((c) => c.url.endsWith("/v1/hello"))).toBe(false);
  });
  it("delegateCoding still goes through as before", async () => {
    const calls = bridge();
    await client.sendTurn(U, { thread: "T", mode: "code", delegateCoding: true });
    expect(turnBody(calls)).toMatchObject({ delegateCoding: true });
    expect(turnBody(calls)).not.toHaveProperty("helpers");
  });
  it("a Codex code turn: delegateCoding or a coding helper is sent as delegateCoding true (the coder on Codex's own model), never a helpers map; chat still refuses delegateCoding", async () => {
    for (const extra of [{ delegateCoding: true }, { helpers: { coding: "sonnet" } }, { helpers: { coding: "sonnet", writing: "haiku" } }]) {
      const calls = bridge();
      await client.sendTurn(U, { thread: "T", mode: "code", engine: "codex", ...extra } as never);
      expect(turnBody(calls), JSON.stringify(extra)).toMatchObject({ engine: "codex", mode: "code", delegateCoding: true });
      expect(turnBody(calls)).not.toHaveProperty("helpers");
    }
    const calls = bridge();
    await client.sendTurn(U, { thread: "T", mode: "code", engine: "codex", helpers: { writing: "haiku" } } as never);
    expect(turnBody(calls)).not.toHaveProperty("delegateCoding");
    expect(turnBody(calls)).not.toHaveProperty("helpers");
    await expect(client.sendTurn(U, { thread: "T", engine: "codex", delegateCoding: true } as never)).rejects.toMatchObject({ status: 400, message: "delegateCoding is only for Claude Code." });
  });
  it("a wrong value throws the bridge's sentence before any network call", async () => {
    const bad: [Record<string, unknown>, string | undefined, string][] = [
      [{ helpers: "x" }, undefined, "helpers must be an object with coding, writing and reading."],
      [{ helpers: null }, undefined, "helpers must be an object with coding, writing and reading."],
      [{ helpers: ["opus"] }, undefined, "helpers must be an object with coding, writing and reading."],
      [{ helpers: { speaking: "opus" } }, undefined, "helpers must be an object with coding, writing and reading."],
      [{ helpers: { writing: "gpt-9" } }, undefined, "That model is not allowed."],
      [{ helpers: { reading: 5 } }, "code", "That model is not allowed."],
      [{ helpers: { reading: null } }, "code", "That model is not allowed."],
      [{ helpers: { coding: "opus" } }, undefined, "helpers.coding is only for code turns."],
      [{ helpers: { coding: "opus" } }, "chat", "helpers.coding is only for code turns."],
    ];
    for (const [o, mode, message] of bad) {
      const calls = bridge();
      await expect(client.sendTurn(U, { thread: "T", ...(mode ? { mode: mode as "code" | "chat" } : {}), ...o } as never), JSON.stringify(o)).rejects.toMatchObject({ status: 400, message });
      expect(calls).toEqual([]);
    }
  });
  it("a bridge whose hello lists no helpers is refused with a plain error, and the turn is never posted", async () => {
    for (const options of [undefined, { models: ALL, efforts: ["low"], delegateCoding: true }]) {
      const calls = bridge({ options });
      await expect(client.sendTurn(U, { thread: "T", helpers: { writing: "opus" } })).rejects.toMatchObject({ status: 400, message: "This bridge is too old for helpers. Update the bridge." });
      expect(calls.some((c) => c.url === `${BRIDGE}/v1/turn`)).toBe(false);
    }
  });
  it("a hello that fails does not block the turn (its own POST reports the real problem)", async () => {
    const calls = bridge({ hello: "down" });
    await client.sendTurn(U, { thread: "T", helpers: { writing: "opus" } });
    expect(turnBody(calls).helpers).toEqual({ writing: "opus" });
  });
});

describe("the reply's helpers and helpersRan", () => {
  it("carries the models and the counts", async () => {
    bridge({ message: { helpers: { coding: "fable", writing: "opus" }, helpersRan: { coder: 2, writer: 1 }, delegateCoding: true } });
    const r = await client.sendTurn(U, { thread: "T", mode: "code", helpers: { coding: "fable", writing: "opus" } });
    expect(r.helpers).toEqual({ coding: "fable", writing: "opus" });
    expect(r.helpersRan).toEqual({ coder: 2, writer: 1 });
    expect(r.delegateCoding).toBe(true);
  });
  it("keeps only the three kinds with allowed models and the three agent names with whole numbers of 1 or more", async () => {
    bridge({ message: { helpers: { coding: "gpt-9", writing: "opus", extra: "opus", reading: 5 }, helpersRan: { coder: 0, writer: 1.5, reader: 3, "general-purpose": 4, Explore: 2 } } });
    const r = await client.sendTurn(U, { thread: "T" });
    expect(r.helpers).toEqual({ writing: "opus" });
    expect(r.helpersRan).toEqual({ reader: 3 });
  });
  it("leaves them out when nothing valid came, or on an older bridge", async () => {
    for (const message of [{}, { helpers: {}, helpersRan: {} }, { helpers: "x", helpersRan: [1] }, { helpers: null, helpersRan: { coder: "2" } }]) {
      bridge({ message });
      const r = await client.sendTurn(U, { thread: "T" });
      expect(r).not.toHaveProperty("helpers");
      expect(r).not.toHaveProperty("helpersRan");
    }
  });
});
