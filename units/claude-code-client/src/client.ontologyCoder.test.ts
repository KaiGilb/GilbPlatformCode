// @vitest-environment node
// W1: a turn that writes ontology does its own coding. The bridge gives a coder helper every tool of the turn (the mint tools too), so such a turn sends no coder.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient } from "./client";

const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const BRIDGE = "http://127.0.0.1:47821";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) => new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const TOOL = (name: string) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
const ALL = ["opus", "sonnet", "haiku", "fable"];
const claudeEntry = { id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: ALL.map((id) => ({ id, label: id })), efforts: ["low", "high"], codeTurns: true, images: true, delegateCoding: true, helperEfforts: true };
const codexEntry = { id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: ["gpt-6.2-sol", "gpt-6.3-astra"].map((id, i) => ({ id, label: id, default: i === 1 })), efforts: ["low", "high"], codeTurns: true, images: false, delegateCoding: true, helperEfforts: true, installed: true, version: "0.175.0", supported: true, account: "chatgpt" };
const OPTIONS = { models: ALL, efforts: ["low", "high"], delegateCoding: true, helpers: { coding: ALL, writing: ALL, reading: ALL } };

let turnBodies: Record<string, any>[] = [];
function stub(tools: unknown[]) {
  turnBodies = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (url === CONTEXT_URL) return json(200, { system: "S", tools });
    if (url === `${BRIDGE}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "0.10.6", codeTurns: true, workspace: true, codeMode: "full", options: OPTIONS, engines: [claudeEntry, codexEntry], crossCoder: ["claude>codex", "codex>claude"] });
    if (url === `${BRIDGE}/v1/turn`) {
      turnBodies.push(body!);
      return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m" }]]);
    }
    return json(200, { ok: true });
  });
}
afterEach(() => vi.unstubAllGlobals());
const run = (extra: Record<string, unknown>) => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, clear: () => store.clear(), length: 0 } as unknown as Storage;
  const c = createClaudeCodeClient({ principal: "https://p.example/base", platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage });
  c.save("s3cret");
  return c.sendTurn([{ role: "user", content: "go" }], { thread: "T", ...extra } as never);
};
const MINT = [TOOL("read_record"), TOOL("mint_term")];
const PLAIN = [TOOL("read_record")];
const code = { mode: "code" };

describe("an ontology turn sends no coder", () => {
  it("Claude: helpers.coding sonnet, with writing and reading kept", async () => {
    stub(MINT);
    await run({ ...code, helpers: { coding: "sonnet", writing: "haiku", reading: "haiku" }, helperEfforts: { coding: "high", writing: "low" } });
    expect(turnBodies[0]).toMatchObject({ model: "opus" });
    expect(turnBodies[0]!.helpers).toEqual({ writing: "haiku", reading: "haiku" });
    expect(turnBodies[0]!.helperEfforts).toEqual({ writing: "low" });
    expect(turnBodies[0]).not.toHaveProperty("delegateCoding");
  });
  it("Claude: only a coder asked: no helpers, no helperEfforts key at all", async () => {
    stub(MINT);
    await run({ ...code, helpers: { coding: "sonnet" }, helperEfforts: { coding: "high" } });
    expect(turnBodies[0]).not.toHaveProperty("helpers");
    expect(turnBodies[0]).not.toHaveProperty("helperEfforts");
  });
  it("Claude: the cross-engine coder is dropped", async () => {
    stub(MINT);
    await run({ ...code, helpers: { coding: { engine: "codex", model: "gpt-6.2-sol" } } });
    expect(turnBodies[0]).not.toHaveProperty("helpers");
    await run({ ...code, helpers: { coding: { engine: "codex", model: "gpt-6.2-sol" }, writing: "haiku" } });
    expect(turnBodies[1]!.helpers).toEqual({ writing: "haiku" });
  });
  it("Claude: delegateCoding true is sent as false, what a turn with coding Off sends; absent stays absent", async () => {
    stub(MINT);
    await run({ ...code, delegateCoding: true });
    expect(turnBodies[0]!.delegateCoding).toBe(false);
    await run({ ...code });
    expect(turnBodies[1]).not.toHaveProperty("delegateCoding");
  });
  it("Codex: coder, cross-engine coder and delegateCoding are all gone; the model is the newest sol", async () => {
    stub(MINT);
    await run({ ...code, engine: "codex", helpers: { coding: "gpt-6.3-astra" }, helperEfforts: { coding: "high" }, delegateCoding: true });
    expect(turnBodies[0]).toMatchObject({ engine: "codex", model: "gpt-6.2-sol" });
    expect(turnBodies[0]).not.toHaveProperty("helpers");
    expect(turnBodies[0]).not.toHaveProperty("helperEfforts");
    // (With a listed coder today's body already sends no delegateCoding on Codex; the rule is only that it never says true.)
    expect(turnBodies[0]!.delegateCoding).not.toBe(true);
    await run({ ...code, engine: "codex", delegateCoding: true });
    expect(turnBodies[1]!.delegateCoding).toBe(false);
    await run({ ...code, engine: "codex", helpers: { coding: { engine: "claude", model: "sonnet" } } });
    expect(turnBodies[2]).not.toHaveProperty("helpers");
    expect(turnBodies[2]).not.toHaveProperty("delegateCoding");
    // A coder asked for by a model Codex does not list used to become delegateCoding: true.
    await run({ ...code, engine: "codex", helpers: { coding: "gpt-unlisted" } });
    for (const b of turnBodies) expect(b.delegateCoding).not.toBe(true);
  });
  it("a chat turn keeps writing and reading", async () => {
    stub(MINT);
    await run({ helpers: { writing: "haiku", reading: "sonnet" }, helperEfforts: { writing: "low", reading: "high" } });
    expect(turnBodies[0]!.helpers).toEqual({ writing: "haiku", reading: "sonnet" });
    expect(turnBodies[0]!.helperEfforts).toEqual({ writing: "low", reading: "high" });
  });
});

describe("a turn that does not write ontology is unchanged", () => {
  it("Claude code turn with the coder, an effort and delegateCoding", async () => {
    stub(PLAIN);
    await run({ ...code, model: "haiku", helpers: { coding: "sonnet", writing: "haiku" }, helperEfforts: { coding: "high" }, delegateCoding: true });
    expect(turnBodies[0]).toMatchObject({ model: "haiku", helpers: { coding: "sonnet", writing: "haiku" }, helperEfforts: { coding: "high" }, delegateCoding: true });
  });
  it("cross-engine coder and Codex coder", async () => {
    stub(PLAIN);
    await run({ ...code, helpers: { coding: { engine: "codex", model: "gpt-6.2-sol" } } });
    expect(turnBodies[0]!.helpers).toEqual({ coding: { engine: "codex", model: "gpt-6.2-sol" } });
    await run({ ...code, engine: "codex", helpers: { coding: "gpt-6.3-astra" } });
    expect(turnBodies[1]!.helpers).toEqual({ coding: "gpt-6.3-astra" });
  });
});
