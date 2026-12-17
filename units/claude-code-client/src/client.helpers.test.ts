// Bridge 0.5.9 / client 0.4.10: a model for each kind of job (coding, writing, reading): the hello's `options.helpers`, the `helpers` turn option, the reply's `helpers` and `helpersRan`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, HELPER_KINDS, HELPER_AGENTS, CODEX_NOT_READY_ON_BRIDGE } from "./client";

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
const bridge = (opts: { options?: unknown; hello?: "down" | "ok"; message?: Record<string, unknown>; engines?: unknown } = {}) => {
  const calls: { url: string; init: RequestInit }[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
    if (url === `${BRIDGE}/v1/hello`) {
      if (opts.hello === "down") throw new TypeError("connection refused");
      return json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.9", codeTurns: true, workspace: true, update: { supported: true, supervised: false, canWrite: true, busy: false }, options: "options" in opts ? opts.options : HELLO_OPTIONS, ...("engines" in opts ? { engines: opts.engines } : {}) });
    }
    if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m", ...(opts.message ?? {}) }]]);
    throw new Error(`unexpected ${url}`);
  });
  return calls;
};
const turnBody = (calls: { url: string; init: RequestInit }[]) => JSON.parse(String(calls.find((c) => c.url === `${BRIDGE}/v1/turn`)!.init.body)) as Record<string, unknown>;
const U = [{ role: "user" as const, content: "hi" }];
const CODEX_ENGINES = [
  { id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: [{ id: "opus", label: "opus" }], efforts: ["low"], codeTurns: true, images: true, delegateCoding: true },
  { id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: [{ id: "gpt-fake-a", label: "A", default: true }, { id: "gpt-fake-b", label: "B" }], efforts: ["low"], codeTurns: true, images: false, delegateCoding: true, installed: true, version: "1.0.0", supported: true, account: "chatgpt" },
];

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
  it("a Codex code turn: delegateCoding or a Claude-named coding helper (no listed Codex model) is sent as delegateCoding true, never a helpers map; chat still refuses delegateCoding", async () => {
    for (const extra of [{ delegateCoding: true }, { helpers: { coding: "sonnet" } }, { helpers: { coding: "sonnet", writing: "haiku" } }]) {
      const calls = bridge({ engines: CODEX_ENGINES });
      await client.sendTurn(U, { thread: "T", mode: "code", engine: "codex", ...extra } as never);
      expect(turnBody(calls), JSON.stringify(extra)).toMatchObject({ engine: "codex", mode: "code", delegateCoding: true });
      expect(turnBody(calls)).not.toHaveProperty("helpers");
    }
    const calls = bridge({ engines: CODEX_ENGINES });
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

// Chat.CodexConnect step 4 (U2): a Codex turn sends the helpers whose model the hello lists for Codex.
describe("helpers on a Codex turn", () => {
  const code = { thread: "T", mode: "code", engine: "codex" } as const;
  const chat = { thread: "T", engine: "codex" } as const;
  it("a code turn sends a listed coder as helpers.coding and no delegateCoding", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...code, helpers: { coding: "gpt-fake-a" } } as never);
    expect(turnBody(calls).helpers).toEqual({ coding: "gpt-fake-a" });
    expect(turnBody(calls)).not.toHaveProperty("delegateCoding");
    const calls2 = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...code, delegateCoding: true, helpers: { coding: "gpt-fake-a" } } as never);
    expect(turnBody(calls2).helpers).toEqual({ coding: "gpt-fake-a" });
    expect(turnBody(calls2)).not.toHaveProperty("delegateCoding");
  });
  it("a code turn with a Claude-named coder sends no helpers and delegateCoding true", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...code, helpers: { coding: "claude-sonnet-4.5" } } as never);
    expect(turnBody(calls)).not.toHaveProperty("helpers");
    expect(turnBody(calls)).toMatchObject({ delegateCoding: true });
  });
  it("a code turn keeps only the coder", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...code, helpers: { coding: "gpt-fake-a", writing: "gpt-fake-b" } } as never);
    expect(turnBody(calls).helpers).toEqual({ coding: "gpt-fake-a" });
  });
  it("a chat turn sends the listed writer and reader, only the listed one, or none", async () => {
    let calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...chat, helpers: { reading: "gpt-fake-b", writing: "gpt-fake-a" } } as never);
    expect(turnBody(calls).helpers).toEqual({ writing: "gpt-fake-a", reading: "gpt-fake-b" });
    calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...chat, helpers: { writing: "gpt-fake-a", reading: "gpt-unlisted" } } as never);
    expect(turnBody(calls).helpers).toEqual({ writing: "gpt-fake-a" });
    calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...chat, helpers: { writing: "gpt-unlisted", reading: "opus" } } as never);
    expect(turnBody(calls)).not.toHaveProperty("helpers");
    expect(turnBody(calls)).not.toHaveProperty("delegateCoding");
  });
  it("a chat turn with helpers.coding throws", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await expect(client.sendTurn(U, { ...chat, helpers: { coding: "gpt-fake-a" } } as never)).rejects.toMatchObject({ status: 400, message: "helpers.coding is only for code turns." });
    expect(calls).toEqual([]);
  });
  it("a hello with no Codex models sends no helpers; a code turn that asked for the coder gets delegateCoding true", async () => {
    // SEC1 F11: a hello with no Codex entry at all (undefined, []) refuses the Codex turn before anything is sent; only a Codex entry with no models runs and sends no helpers.
    for (const engines of [undefined, []]) {
      const calls = bridge({ engines });
      await expect(client.sendTurn(U, { ...chat, helpers: { writing: "gpt-fake-a" } } as never)).rejects.toMatchObject({ status: 400, message: CODEX_NOT_READY_ON_BRIDGE });
      expect(calls.some((c) => c.url === `${BRIDGE}/v1/turn`)).toBe(false);
    }
    for (const engines of [[{ ...CODEX_ENGINES[1], models: [] }]]) {
      let calls = bridge({ engines });
      await client.sendTurn(U, { ...chat, helpers: { writing: "gpt-fake-a" } } as never);
      expect(turnBody(calls)).not.toHaveProperty("helpers");
      calls = bridge({ engines });
      await client.sendTurn(U, { ...code, helpers: { coding: "gpt-fake-a" } } as never);
      expect(turnBody(calls)).not.toHaveProperty("helpers");
      expect(turnBody(calls)).toMatchObject({ delegateCoding: true });
    }
  });
  it("a Codex turn is not refused as too old when the hello has a Codex entry but no options.helpers", async () => {
    for (const options of [undefined, { models: ALL, efforts: ["low"], delegateCoding: true }]) {
      const calls = bridge({ options, engines: CODEX_ENGINES });
      await client.sendTurn(U, { ...chat, helpers: { writing: "gpt-fake-a" } } as never);
      expect(turnBody(calls).helpers).toEqual({ writing: "gpt-fake-a" });
    }
  });
  it("reads the hello once per turn when helpers and roleModels are both given", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await client.sendTurn(U, { ...chat, helpers: { writing: "gpt-fake-a" }, roleModels: { "Agent.Writing": "gpt-fake-b" } } as never);
    expect(calls.filter((c) => c.url === `${BRIDGE}/v1/hello`).length).toBe(1);
  });
  it("a Claude turn still refuses a Codex model in helpers", async () => {
    const calls = bridge({ engines: CODEX_ENGINES });
    await expect(client.sendTurn(U, { thread: "T", helpers: { writing: "gpt-fake-a" } } as never)).rejects.toMatchObject({ status: 400, message: "That model is not allowed." });
    expect(calls).toEqual([]);
  });
});

describe("S-HELPEFF-1 helperEfforts", () => {
  const claudeWith = (extra: Record<string, unknown>) => [{ ...CODEX_ENGINES[0], ...extra }, CODEX_ENGINES[1]];
  it("the hello's engine entry keeps helperEfforts only when it is exactly true", async () => {
    for (const [v, want] of [[true, true], [false, false], ["true", false], [1, false], [undefined, false]] as const) {
      bridge({ engines: claudeWith(v === undefined ? {} : { helperEfforts: v }) });
      const e = (await client.bridgeInfo()).engines?.find((x) => x.id === "claude");
      expect(e?.helperEfforts === true, String(v)).toBe(want);
    }
  });
  it("is sent only for the kinds that have a helper, and only when the engine's entry says true", async () => {
    let calls = bridge({ engines: claudeWith({ helperEfforts: true }) });
    await client.sendTurn(U, { thread: "T", helpers: { writing: "opus" }, helperEfforts: { writing: "high", reading: "low" } });
    expect(turnBody(calls).helperEfforts).toEqual({ writing: "high" });
    calls = bridge({ engines: claudeWith({}) });
    await client.sendTurn(U, { thread: "T", helpers: { writing: "opus" }, helperEfforts: { writing: "high" } });
    expect(turnBody(calls)).not.toHaveProperty("helperEfforts");
    calls = bridge({ engines: claudeWith({ helperEfforts: true }) });
    await client.sendTurn(U, { thread: "T", helpers: { writing: "opus" } });
    expect(turnBody(calls)).not.toHaveProperty("helperEfforts");
  });
  it("a bad shape or an effort the engine does not know throws before any request", async () => {
    const calls = bridge({ engines: claudeWith({ helperEfforts: true }) });
    await expect(client.sendTurn(U, { thread: "T", helpers: { writing: "opus" }, helperEfforts: { writing: "ultra" } })).rejects.toMatchObject({ message: "That effort is not allowed." });
    await expect(client.sendTurn(U, { thread: "T", helpers: { writing: "opus" }, helperEfforts: { speaking: "low" } as never })).rejects.toMatchObject({ message: "helperEfforts must be an object with coding, writing and reading." });
    expect(calls).toHaveLength(0);
  });
});
