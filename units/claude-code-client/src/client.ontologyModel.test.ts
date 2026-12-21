// @vitest-environment node
// W1 (S.OntologyWriterModel.RunnerRule): a run whose offered tools write ontology uses Opus on Claude and the newest Sol on Codex, never another model.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, type ClaudeCodeClient } from "./client";

const PLATFORM = "https://platform.example";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const BRIDGE = "http://127.0.0.1:47821";
const PRINCIPAL = "https://p.example/base";
const NO_SOL = "Ontology is written only with Codex's Sol model, and your Codex does not list one. Nothing was written.";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const TOOL = (name: string) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
const LIVE_LIST = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna"];
const claudeEntry = { id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: ["opus", "sonnet", "haiku", "fable"].map((id) => ({ id, label: id })), efforts: ["low"], codeTurns: true, images: true, delegateCoding: true };
const codexOf = (ids: string[]) => ({ id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: ids.map((id, i) => ({ id, label: id, default: i === 0 })), efforts: ["low"], codeTurns: true, images: false, delegateCoding: true, installed: true, version: "0.175.0", supported: true, account: "chatgpt" });
const hopOf = (role: string, tools: unknown[]) => ({ id: "hop1", via: "run_named_role", role, task: "do it", system: `You are ${role}.`, tools, answer: { role } });

let calls: { url: string; body: Record<string, any> | null }[] = [];
function stub(o: { hop: unknown; ctxTools?: unknown[]; codexIds?: string[] }) {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: o.ctxTools ?? [TOOL("run_named_role")] });
    if (url === TOOL_URL) return json(200, body?.name === "hop_done" ? { result: "{}" } : { hop: o.hop });
    if (url === `${BRIDGE}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge", build: "0.10.6", engines: [claudeEntry, codexOf(o.codexIds ?? LIVE_LIST)] });
    if (url === `${BRIDGE}/v1/turn`) {
      if (body?.parentTurnId !== undefined) return sse([["start", { ok: true, turnId: "n1" }], ["message", { role: "assistant", content: "ok", model: "m" }]]);
      return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "main-m" }]]);
    }
    return json(200, { ok: true });
  });
}
afterEach(() => vi.unstubAllGlobals());
const mk = (): ClaudeCodeClient => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, clear: () => store.clear(), length: 0 } as unknown as Storage;
  const c = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage });
  c.save("s3cret");
  return c;
};
const run = (extra: Record<string, unknown> = {}) => mk().sendTurn([{ role: "user", content: "go" }], { thread: "T", onApproval: async () => true, ...extra } as never);
const nested = () => calls.filter((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId !== undefined).map((c) => c.body!);
const main = () => calls.filter((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId === undefined).map((c) => c.body!);
const hopDone = () => calls.filter((c) => c.url === TOOL_URL && c.body?.name === "hop_done");
const MINT = [TOOL("read_record"), TOOL("mint_term")];

describe("a hand-off that writes ontology (Claude)", () => {
  it("a Haiku turn: the Concept hop posts model opus", async () => {
    stub({ hop: hopOf("Agent.Concept", MINT) });
    await run({ model: "haiku" });
    expect(nested().map((b) => b.model)).toEqual(["opus"]);
    expect(main()[0]!.model).toBe("haiku");
  });
  it("roleModels says haiku for Agent.Concept: still opus; fable too", async () => {
    for (const m of ["haiku", "fable", "sonnet"]) {
      stub({ hop: hopOf("Agent.Concept", MINT) });
      await run({ roleModels: { "Agent.Concept": m } });
      expect(nested()[0]!.model, m).toBe("opus");
    }
  });
  it("the test is the tool list, not the role: any role with refuse_term/mint_taxa/change_term is forced; a function.name shape too", async () => {
    for (const tools of [[TOOL("refuse_term")], [TOOL("mint_taxa")], [TOOL("change_term")], [{ type: "function", function: { name: "mint_term" } }]]) {
      stub({ hop: hopOf("Agent.Other", tools) });
      await run({ roleModels: { "Agent.Other": "haiku" } });
      expect(nested()[0]!.model).toBe("opus");
    }
  });
  it("a hop without those tools carries no model, even one named Agent.Concept", async () => {
    stub({ hop: hopOf("Agent.Concept", [TOOL("read_record")]) });
    await run({ model: "haiku" });
    expect(nested()[0]).not.toHaveProperty("model");
    expect(JSON.stringify(nested()[0])).toBe(JSON.stringify({ prompt: "do it", system: "You are Agent.Concept.", tools: [TOOL("read_record")], parentTurnId: "t1", parentCallId: "c1", approvals: 1 }));
  });
  it("the non-ontology hop of the same turn keeps its roleModels model", async () => {
    stub({ hop: hopOf("Agent.Writing", [TOOL("read_record")]) });
    await run({ model: "haiku", roleModels: { "Agent.Writing": "sonnet", "Agent.Concept": "haiku" } });
    expect(nested()[0]!.model).toBe("sonnet");
  });
});

describe("a hand-off that writes ontology (Codex)", () => {
  it("takes the newest sol of the hello's list", async () => {
    stub({ hop: hopOf("Agent.Concept", MINT) });
    await run({ engine: "codex", model: "gpt-6.3-astra" });
    expect(nested().map((b) => b.model)).toEqual(["gpt-6.2-sol"]);
    expect(nested()[0]).not.toHaveProperty("engine");
  });
  it("the version is compared number by number", async () => {
    stub({ hop: hopOf("Agent.Concept", MINT), codexIds: ["gpt-6-sol", "gpt-6.2-sol", "gpt-6.10-sol", "gpt-7-astra"] });
    await run({ engine: "codex" });
    expect(nested()[0]!.model).toBe("gpt-6.10-sol");
  });
  it("no sol: no nested turn is posted, the hop is closed, the answer is the plain error", async () => {
    stub({ hop: hopOf("Agent.Concept", MINT), codexIds: ["gpt-6.3-astra", "gpt-6.1-terra"] });
    const reply = await run({ engine: "codex" });
    expect(nested()).toEqual([]);
    expect(hopDone()).toHaveLength(1);
    const answer = calls.find((c) => c.body && typeof c.body.result === "string" && c.body.result.includes("Sol model"));
    expect(answer?.body).toMatchObject({ isError: true });
    expect(JSON.parse(answer!.body!.result)).toMatchObject({ error: NO_SOL, role: "Agent.Concept" });
    expect(reply.content).toBe("done");
  });
  it("a Codex hop that does not write ontology is as before", async () => {
    stub({ hop: hopOf("Agent.Writing", [TOOL("read_record")]), codexIds: ["gpt-6.3-astra"] });
    await run({ engine: "codex" });
    expect(nested()[0]).not.toHaveProperty("model");
  });
});

describe("a turn whose main agent writes ontology", () => {
  it("Claude, picked on haiku: the body says opus; without a model it still says opus", async () => {
    for (const model of ["haiku", undefined]) {
      stub({ hop: hopOf("Agent.X", []), ctxTools: [TOOL("mint_term"), TOOL("read_record")] });
      await run(model ? { model } : {});
      expect(main()[0]!.model).toBe("opus");
    }
  });
  it("a turn without those tools keeps opts.model, or none, byte for byte", async () => {
    stub({ hop: hopOf("Agent.X", []) });
    await run({ model: "haiku" });
    expect(main()[0]!.model).toBe("haiku");
    stub({ hop: hopOf("Agent.X", []) });
    await run({});
    expect(main()[0]).not.toHaveProperty("model");
  });
  it("Codex with a sol: the newest sol replaces the model", async () => {
    stub({ hop: hopOf("Agent.X", []), ctxTools: [TOOL("refuse_term")] });
    await run({ engine: "codex", model: "gpt-6.3-astra" });
    expect(main()[0]!.model).toBe("gpt-6.2-sol");
  });
  it("Codex without a sol: a 400 with the plain words, and the bridge is never asked to start", async () => {
    stub({ hop: hopOf("Agent.X", []), ctxTools: [TOOL("change_term")], codexIds: ["gpt-6.3-astra"] });
    await expect(run({ engine: "codex", model: "gpt-6.3-astra" })).rejects.toMatchObject({ status: 400, message: NO_SOL });
    expect(main()).toEqual([]);
  });
  it("a valid effort goes through unchanged (the bridge clamps it to the model)", async () => {
    stub({ hop: hopOf("Agent.X", []), ctxTools: [TOOL("mint_term")] });
    await run({ model: "haiku", effort: "max" });
    expect(main()[0]).toMatchObject({ model: "opus", effort: "max" });
  });
});
