// Grok is a third engine. These tests stub the bridge: the real bridge does not speak grok yet.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createClaudeCodeClient,
  GROK_CODE_NEEDS_UPDATE,
  GROK_EFFORTS,
  GROK_NO_EACH_WRITE,
  GROK_NO_HELPERS,
  GROK_NOT_READY_ON_BRIDGE,
  ONTOLOGY_NOT_ON_GROK,
  type ClaudeCodeClient,
} from "./client";

const PLATFORM = "https://platform.example.test";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const TOOL_URL = `${PLATFORM}/base/ai/claude-code/tool`;
const BRIDGE = "http://127.0.0.1:47821";
const PRINCIPAL = "https://p.example/base";
const PREFIX = `gilb.claude-code-session.${PRINCIPAL}.`;
const U = [{ role: "user" as const, content: "hi" }];
const ONTOLOGY = "Ontology is written only on Claude Opus or the newest Codex model. Switch the engine for this job.";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const TOOL = (name: string) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    clear: () => m.clear(),
    get length() {
      return m.size;
    },
  } as Storage;
}

const grokEntry = (over: Record<string, unknown> = {}) => ({
  id: "grok",
  name: "Grok",
  installed: true,
  version: "5.0.0",
  supported: true,
  account: "grok",
  ready: true,
  billing: "grok-subscription",
  models: [{ id: "grok-4", label: "Grok 4", default: true, efforts: ["low", "medium", "high", "xhigh", "max", "ultra"] }],
  efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  codeTurns: true,
  images: true,
  delegateCoding: true,
  research: true,
  ...over,
});

type HelloKind = "ready" | "not-ready" | "old" | "claude-only" | "down" | "http500" | "unpaired" | "bad-core" | "custom";

function setup(o: { hello?: HelloKind; startCommand?: string; customEngines?: unknown[]; ctx?: Record<string, unknown> } = {}) {
  const store = memoryStorage();
  const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
  let hellos = 0;
  const client = createClaudeCodeClient({
    principal: PRINCIPAL,
    platformOrigin: PLATFORM,
    bridgeUrl: BRIDGE,
    getAuthHeaders: async () => ({ authorization: "DPoP tok" }),
    storage: store,
    ...(o.startCommand !== undefined ? { startCommand: o.startCommand } : {}),
  });
  client.save("s3cret");
  const hello = o.hello ?? "ready";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, method: init.method ?? "GET", body });
    if (url === CONTEXT_URL) return json(200, o.ctx ?? { system: "S", tools: [TOOL("list_vaults")] });
    if (url === TOOL_URL) {
      if (body?.name === "hop_done") return json(200, { result: "{}" });
      return json(200, { hop: { id: "h1", via: "run_named_role", role: "Agent.Writing", task: "do it", system: "You are Agent.Writing.", tools: [TOOL("read_record")], answer: { role: "Agent.Writing" } } });
    }
    if (url === `${BRIDGE}/v1/hello`) {
      hellos += 1;
      if (hello === "down") throw new TypeError("connection refused");
      if (hello === "http500") return json(500, {});
      const paired = hello !== "unpaired";
      const engines =
        hello === "custom" ? o.customEngines
        : hello === "old" || hello === "unpaired" ? undefined
        : hello === "claude-only" ? [{ id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: [{ id: "opus", label: "opus" }], efforts: ["low"], codeTurns: true, images: true, delegateCoding: true }]
        : hello === "not-ready" ? [grokEntry({ ready: false, reason: "Grok is not signed in." })]
        : hello === "bad-core" ? [grokEntry({ billing: "chatgpt-subscription" })]
        : [grokEntry()];
      return json(200, {
        bridge: "gilb-claude-code-bridge",
        build: hello === "old" ? "0.8.6" : "0.9.0",
        ...(paired ? { update: { supported: true, supervised: false, canWrite: true, busy: false } } : {}),
        ...(engines ? { engines } : {}),
      });
    }
    if (url === `${BRIDGE}/v1/turn`) {
      if (body?.parentTurnId !== undefined) return sse([["start", { ok: true, turnId: "n1" }], ["message", { role: "assistant", content: "nested", model: "grok-4", engine: "grok" }]]);
      return sse([
        ["start", { ok: true, turnId: "t1" }],
        ["status", { engine: "grok", account: "grok", model: "grok-4" }],
        ["message", {
          role: "assistant",
          content: "done",
          model: "grok-4",
          engine: "grok",
          effort: "max",
          sessionId: "sess-grok",
          budgetSpent: true,
          payer: "person-grok",
          usage: { model: "grok-4", contextWindow: 1000, inputTokens: 2, outputTokens: 3 },
          replyStats: { durationMs: 12, models: [{ model: "grok-4", outputTokens: 3 }] },
        }],
      ]);
    }
    throw new Error(`unexpected ${url}`);
  });
  const turns = () => calls.filter((c) => c.url === `${BRIDGE}/v1/turn`);
  return { client, calls, store, hellos: () => hellos, turns };
}

afterEach(() => vi.unstubAllGlobals());

describe("GROK constants", () => {
  it("exports the five efforts and the fixed sentences", () => {
    expect([...GROK_EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(GROK_NOT_READY_ON_BRIDGE).toBe("Grok is not ready on your bridge yet. Check that the bridge is running and up to date, then try again.");
    expect(GROK_CODE_NEEDS_UPDATE).toBe("Grok cannot work in your folder from this bridge. Update the bridge, or use Claude Code or Codex.");
    expect(GROK_NO_EACH_WRITE).toBe("This bridge cannot let Grok ask before each change. Update the bridge.");
    expect(GROK_NO_HELPERS).toBe("Grok does the code work itself. It has no separate coding, writing or reading helper.");
    expect(ONTOLOGY_NOT_ON_GROK).toBe(ONTOLOGY);
  });
});

describe("the hello parser reads a grok entry with Codex's strictness", () => {
  it("keeps a good entry, keeps codeTurns as the hello says it, drops an unknown effort, and skips a model that does not start with grok-", async () => {
    const { client } = setup({
      hello: "custom",
      customEngines: [grokEntry({
        codeTurns: true,
        models: [
          { id: "grok-4", label: "Grok 4", default: true },
          { id: "gpt-5", label: "not grok" },
          { id: "claude-opus-5", label: "claude" },
          { id: "Grok-4", label: "upper" },
        ],
        efforts: ["low", "ultra", "max", "persistent"],
      })],
    });
    const info = await client.bridgeInfo();
    const entry = info.engines?.find((e) => e.id === "grok");
    expect(entry).toMatchObject({
      id: "grok",
      name: "Grok",
      billing: "grok-subscription",
      account: "grok",
      ready: true,
      codeTurns: true,
      images: true,
      delegateCoding: true,
      installed: true,
      supported: true,
      approvals: ["session"],
      efforts: ["low", "max"],
    });
    expect(entry?.models.map((m) => m.id)).toEqual(["grok-4"]);
  });

  it("a bad core field drops the entry; an unknown effort or a bad model does not", async () => {
    const { client } = setup({
      hello: "custom",
      customEngines: [
        grokEntry({ account: "chatgpt" }),
        grokEntry({ name: "x".repeat(41) }),
        grokEntry({ codeTurns: "yes" }),
        grokEntry({ installed: "yes" }),
        grokEntry({ efforts: ["nope"], models: [{ id: "not-grok", label: "n" }, { id: "grok-4", label: "Grok 4" }] }),
      ],
    });
    const info = await client.bridgeInfo();
    expect(info.engines).toHaveLength(1);
    expect(info.engines?.[0]).toMatchObject({ id: "grok", efforts: [], models: [{ id: "grok-4", label: "Grok 4" }] });
  });

  it("reads at most 50 models and defaults a missing approvals list to session", async () => {
    const models = Array.from({ length: 60 }, (_, i) => ({ id: `grok-${i}`, label: `g${i}` }));
    const { client } = setup({ hello: "custom", customEngines: [grokEntry({ models, approvals: undefined })] });
    const info = await client.bridgeInfo();
    const entry = info.engines?.find((e) => e.id === "grok");
    expect(entry?.models).toHaveLength(50);
    expect(entry?.models[0]?.id).toBe("grok-0");
    expect(entry?.models.at(-1)?.id).toBe("grok-49");
    expect(entry?.approvals).toEqual(["session"]);
  });

  it("keeps codeTurns false, and keeps each-write when the hello lists it", async () => {
    const { client } = setup({ hello: "custom", customEngines: [grokEntry({ codeTurns: false, approvals: ["session", "each-write"] })] });
    const entry = (await client.bridgeInfo()).engines?.find((e) => e.id === "grok");
    expect(entry).toMatchObject({ codeTurns: false, approvals: ["session", "each-write"] });
  });
});

describe("a Grok turn is sent only when a fresh hello lists a ready grok entry", () => {
  it.each([["old"], ["claude-only"], ["not-ready"], ["bad-core"]] as const)("hello %s refuses before any request that starts work", async (hello) => {
    const { calls, client } = setup({ hello });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4" })).rejects.toMatchObject({ status: 400, message: GROK_NOT_READY_ON_BRIDGE });
    expect(calls.some((c) => c.url === CONTEXT_URL || c.url === `${BRIDGE}/v1/turn`)).toBe(false);
  });

  it.each([["down"], ["http500"]] as const)("hello %s names Grok and says the bridge is not running", async (hello) => {
    const { calls, client } = setup({ hello });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok" })).rejects.toMatchObject({
      status: 0,
      message: "Grok cannot be reached: the bridge is not running on this computer.",
    });
    expect(calls.some((c) => c.url === CONTEXT_URL || c.url === `${BRIDGE}/v1/turn`)).toBe(false);
  });

  it("a start command is named the way Codex's is, with the word Grok", async () => {
    const { client } = setup({ hello: "down", startCommand: "node ~/.gilb-claude-code-bridge.mjs" });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok" })).rejects.toMatchObject({
      status: 0,
      message: "Grok cannot be reached: the bridge is not running on this computer. Start it in Terminal with: node ~/.gilb-claude-code-bridge.mjs",
    });
  });

  it("an unpaired hello uses the Claude pairing sentences", async () => {
    const { client, store } = setup({ hello: "unpaired" });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok" })).rejects.toMatchObject({
      status: 401,
      message: "The bridge no longer knows this pairing. Press Connect and enter its new code.",
    });
    expect(store.length).toBe(0);
    const bare = createClaudeCodeClient({
      principal: PRINCIPAL,
      platformOrigin: PLATFORM,
      bridgeUrl: BRIDGE,
      getAuthHeaders: async () => ({}),
      storage: memoryStorage(),
    });
    await expect(bare.sendTurn(U, { thread: "T", engine: "grok" })).rejects.toMatchObject({ status: 401, message: "Claude Code is not connected. Press Connect." });
  });

  it("ready: true sends engine grok, the model and the effort, and never mode, helpers or delegateCoding", async () => {
    const { client, turns } = setup();
    const statuses: Record<string, unknown>[] = [];
    const reply = await client.sendTurn(U, {
      thread: "T",
      engine: "grok",
      model: "grok-4",
      effort: "max",
      delegateCoding: false,
      onBridgeStatus: (s) => statuses.push(s),
    });
    expect(turns()[0]?.body).toMatchObject({ engine: "grok", model: "grok-4", effort: "max", prompt: "hi" });
    expect(turns()[0]?.body).not.toHaveProperty("mode");
    expect(turns()[0]?.body).not.toHaveProperty("helpers");
    expect(turns()[0]?.body).not.toHaveProperty("helperEfforts");
    expect(turns()[0]?.body).not.toHaveProperty("delegateCoding");
    expect(reply).toMatchObject({
      payer: "person-grok",
      engine: "grok",
      model: "grok-4",
      effort: "max",
      budgetSpent: true,
      usage: { model: "grok-4", contextWindow: 1000, inputTokens: 2, outputTokens: 3 },
      replyStats: { durationMs: 12, models: [{ model: "grok-4", outputTokens: 3 }] },
    });
    expect(statuses[0]).toEqual({ nested: false, apiKeySource: null, model: "grok-4", engine: "grok", account: "grok" });
  });
});

describe("a Grok turn is refused on the page before any request", () => {
  it.each([
    [{ helpers: { writing: "grok-4" } }, GROK_NO_HELPERS],
    [{ helpers: { coding: "grok-4" } }, GROK_NO_HELPERS],
    [{ helpers: { reading: "grok-4" } }, GROK_NO_HELPERS],
    [{ helpers: { coding: { engine: "codex", model: "gpt-5" } } }, GROK_NO_HELPERS],
    [{ helperEfforts: { writing: "low" } }, GROK_NO_HELPERS],
    [{ helperEfforts: { coding: "max" } }, GROK_NO_HELPERS],
    [{ helperEfforts: { reading: "low" } }, GROK_NO_HELPERS],
    [{ delegateCoding: true }, GROK_NO_HELPERS],
    [{ model: "gpt-5" }, "That model is not allowed."],
    [{ model: "grok" }, "That model is not allowed."],
    [{ model: "claude-opus-5" }, "That model is not allowed."],
    [{ effort: "ultra" as const }, "That effort is not allowed."],
  ])("%j throws %s and fetches nothing", async (extra, message) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage: memoryStorage() });
    client.save("s3cret");
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", ...extra } as never)).rejects.toMatchObject({ status: 400, message });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a turn whose fetch fails, and whose hello then fails too, uses the Grok not-running sentence", async () => {
    const { client } = setup();
    const orig = globalThis.fetch;
    let turnAttempted = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/v1/turn")) {
        turnAttempted = true;
        throw new TypeError("connection refused");
      }
      // The client asks hello once more to tell a dropped request from a bridge that is down. Down: the Grok sentence.
      if (turnAttempted) throw new TypeError("connection refused");
      return orig(url, init);
    });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4" })).rejects.toMatchObject({
      status: 0,
      message: "Grok cannot be reached: the bridge is not running on this computer.",
    });
    expect(turnAttempted).toBe(true);
  });
});

describe("Grok sessions are stored apart from Claude and Codex", () => {
  it("writes engine-grok/<thread>, leaves the other keys, and resumes only that key", async () => {
    const { client, store, turns } = setup();
    const claudeKey = `${PREFIX}main`;
    const codexKey = `${PREFIX}engine-codex/${encodeURIComponent("main")}`;
    const grokKey = `${PREFIX}engine-grok/${encodeURIComponent("main")}`;
    store.setItem(claudeKey, JSON.stringify({ sessionId: "claude-stays", covers: 99 }));
    store.setItem(codexKey, JSON.stringify({ sessionId: "codex-stays", covers: 99 }));
    await client.sendTurn(U, { thread: "main", engine: "grok", model: "grok-4" });
    expect(store.getItem(claudeKey)).toBe(JSON.stringify({ sessionId: "claude-stays", covers: 99 }));
    expect(store.getItem(codexKey)).toBe(JSON.stringify({ sessionId: "codex-stays", covers: 99 }));
    expect(JSON.parse(store.getItem(grokKey) ?? "null")).toMatchObject({ sessionId: "sess-grok", covers: 2 });
    expect(client.sessionWillResume("main", 3, { engine: "grok" })).toBe(true);
    expect(client.sessionWillResume("main", 3, { engine: "claude" })).toBe(false);
    expect(client.sessionWillResume("main", 3, { engine: "codex" })).toBe(false);
    await client.sendTurn(
      [{ role: "user", content: "hi" }, { role: "assistant", content: "done" }, { role: "user", content: "again" }],
      { thread: "main", engine: "grok", model: "grok-4" },
    );
    expect(turns()[1]?.body).toMatchObject({ engine: "grok", sessionId: "sess-grok" });
    expect(store.getItem(claudeKey)).toBe(JSON.stringify({ sessionId: "claude-stays", covers: 99 }));
  });

  it("disconnect clears the grok key along with the others under the prefix", () => {
    const store = memoryStorage();
    const client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage: store });
    client.save("s3cret");
    const grokKey = `${PREFIX}engine-grok/${encodeURIComponent("main")}`;
    store.setItem(grokKey, JSON.stringify({ sessionId: "g", covers: 1 }));
    store.setItem(`${PREFIX}main`, JSON.stringify({ sessionId: "c", covers: 1 }));
    store.setItem(`${PREFIX}engine-codex/${encodeURIComponent("main")}`, JSON.stringify({ sessionId: "x", covers: 1 }));
    store.setItem("someone-else", "keep");
    vi.stubGlobal("fetch", async () => json(200, {}));
    client.disconnect();
    expect(store.getItem(grokKey)).toBeNull();
    expect(store.getItem(`${PREFIX}main`)).toBeNull();
    expect(store.getItem(`${PREFIX}engine-codex/${encodeURIComponent("main")}`)).toBeNull();
    expect(store.getItem("someone-else")).toBe("keep");
  });
});

describe("an empty or failed Grok answer names Grok", () => {
  it("no answer", async () => {
    const { client } = setup();
    const orig = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/v1/turn")) return sse([["start", { ok: true, turnId: "t1" }]]);
      return orig(url, init);
    });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4" })).rejects.toMatchObject({ status: 502, message: "Grok returned no answer." });
  });

  it("an error frame with no sentence", async () => {
    const { client } = setup();
    const orig = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/v1/turn")) return sse([["start", { ok: true, turnId: "t1" }], ["error", {}]]);
      return orig(url, init);
    });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4" })).rejects.toMatchObject({ status: 502, message: "Grok could not answer." });
  });
});

describe("a hand-off of a Grok turn stays on Grok", () => {
  function hopSetup(hopTools: unknown[], roleModels?: Record<string, string>) {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    let hellos = 0;
    let grokReady = true;
    const store = memoryStorage();
    const client: ClaudeCodeClient = createClaudeCodeClient({
      principal: PRINCIPAL,
      platformOrigin: PLATFORM,
      bridgeUrl: BRIDGE,
      getAuthHeaders: async () => ({}),
      storage: store,
    });
    client.save("s3cret");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, body });
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("run_named_role")] });
      if (url === TOOL_URL) return json(200, body?.name === "hop_done" ? { result: "{}" } : { hop: { id: "h1", via: "run_named_role", role: "Agent.Writing", task: "do it", system: "You are Agent.Writing.", tools: hopTools, answer: { role: "Agent.Writing" } } });
      if (url === `${BRIDGE}/v1/hello`) {
        hellos += 1;
        return json(200, {
          bridge: "gilb-claude-code-bridge",
          build: "0.9.0",
          update: { supported: true, supervised: false, canWrite: true, busy: false },
          engines: grokReady ? [grokEntry()] : [],
        });
      }
      if (url === `${BRIDGE}/v1/turn`) {
        if (body?.parentTurnId !== undefined) return sse([["start", { ok: true, turnId: "n1" }], ["message", { role: "assistant", content: "nested ok", model: "grok-4" }]]);
        return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }]]);
      }
      return json(200, {});
    });
    const nested = () => calls.filter((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId !== undefined).map((c) => c.body!);
    const mains = () => calls.filter((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId === undefined).map((c) => c.body!);
    return {
      client,
      calls,
      nested,
      mains,
      hellos: () => hellos,
      dropGrok: () => { grokReady = false; },
      run: () => client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4", ...(roleModels ? { roleModels } : {}) }),
    };
  }

  it("a nested turn omits engine, the way Codex does, and is not forced onto a Claude model", async () => {
    const listed = hopSetup([TOOL("read_record")], { "Agent.Writing": "grok-4" });
    await listed.run();
    expect(listed.mains()[0]).toMatchObject({ engine: "grok", model: "grok-4" });
    expect(listed.nested()[0]).not.toHaveProperty("engine");
    expect(listed.nested()[0]).not.toHaveProperty("approvals");
    expect(listed.nested()[0]).toMatchObject({ parentTurnId: "t1", parentCallId: "c1", model: "grok-4" });
    expect(listed.nested()[0]?.model).not.toBe("opus");

    const claudeName = hopSetup([TOOL("read_record")], { "Agent.Writing": "opus" });
    await claudeName.run();
    expect(claudeName.nested()[0]).not.toHaveProperty("engine");
    expect(claudeName.nested()[0]).not.toHaveProperty("model");
  });

  it("a nested turn is not posted when the fresh hello no longer lists a ready Grok", async () => {
    const h = hopSetup([TOOL("read_record")]);
    const orig = globalThis.fetch;
    let seenHello = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/v1/hello")) {
        seenHello += 1;
        if (seenHello > 1) h.dropGrok();
      }
      return orig(url, init);
    });
    await h.run();
    expect(h.nested()).toEqual([]);
    expect(h.hellos()).toBeGreaterThanOrEqual(2);
    const answer = h.calls.find((c) => typeof c.body?.result === "string" && String(c.body.result).includes("not ready"));
    expect(String(answer?.body?.result)).toContain(GROK_NOT_READY_ON_BRIDGE);
  });
});

describe("ontology is refused on Grok", () => {
  it("a main turn throws the sentence after the platform context and before the bridge turn", async () => {
    const { client, calls } = setup({ ctx: { system: "S", tools: [TOOL("mint_term"), TOOL("list_vaults")] } });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4" })).rejects.toMatchObject({ status: 400, message: ONTOLOGY });
    expect(calls.some((c) => c.url === CONTEXT_URL)).toBe(true);
    expect(calls.some((c) => c.url === `${BRIDGE}/v1/turn`)).toBe(false);
    expect(calls.some((c) => JSON.stringify(c.body).includes("opus"))).toBe(false);
  });

  it("a hand-off that writes ontology is closed and not posted, and no Claude model is set", async () => {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    const client = createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({}), storage: memoryStorage() });
    client.save("s3cret");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, body });
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("run_named_role")] });
      if (url === TOOL_URL) return json(200, body?.name === "hop_done" ? { result: "{}" } : { hop: { id: "h1", via: "run_named_role", role: "Agent.Concept", task: "do it", system: "You are Agent.Concept.", tools: [TOOL("mint_term")], answer: { role: "Agent.Concept" } } });
      if (url === `${BRIDGE}/v1/hello`) {
        return json(200, { bridge: "gilb-claude-code-bridge", build: "0.9.0", update: { supported: true, supervised: false, canWrite: true, busy: false }, engines: [grokEntry()] });
      }
      if (url === `${BRIDGE}/v1/turn` && body?.parentTurnId !== undefined) throw new Error("the nested turn must not be posted");
      if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }]]);
      return json(200, {});
    });
    const reply = await client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4", roleModels: { "Agent.Concept": "opus" } });
    expect(reply.content).toBe("done");
    expect(calls.filter((c) => c.url === `${BRIDGE}/v1/turn`)).toHaveLength(1);
    expect(calls.filter((c) => c.url === TOOL_URL && c.body?.name === "hop_done")).toHaveLength(1);
    const answer = calls.find((c) => typeof c.body?.result === "string" && String(c.body.result).includes("Ontology"));
    expect(JSON.parse(String(answer?.body?.result))).toMatchObject({ error: ONTOLOGY, role: "Agent.Concept" });
    expect(calls.some((c) => c.body?.model === "opus")).toBe(false);
  });
});

describe("research stays off on Grok", () => {
  it("strips ask_agent_research and does not add the offer, even when the hello says research true", async () => {
    const offer = { v: 1, tool: TOOL("ask_agent_research") };
    const asked = vi.fn(async () => false);
    const { client, turns } = setup({
      ctx: { system: "S", tools: [TOOL("list_vaults"), TOOL("ask_agent_research")], research: offer },
    });
    await client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4", onApproval: asked });
    const names = (turns()[0]?.body?.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(["list_vaults"]);
    expect(asked).not.toHaveBeenCalled();
  });

  it("does not add the offer when the platform sends it and the tool is not already listed", async () => {
    const { client, turns } = setup({
      ctx: { system: "S", tools: [TOOL("list_vaults")], research: { v: 1, tool: TOOL("ask_agent_research") } },
    });
    await client.sendTurn(U, { thread: "T", engine: "grok", model: "grok-4", onApproval: async () => true });
    const names = (turns()[0]?.body?.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(["list_vaults"]);
  });

  it("a code turn does not list research either, and does not ask", async () => {
    const asked = vi.fn(async () => true);
    const { client, turns } = setup({
      ctx: { system: "S", tools: [TOOL("list_vaults"), TOOL("ask_agent_research")], research: { v: 1, tool: TOOL("ask_agent_research") } },
    });
    await client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", model: "grok-4", onApproval: asked });
    const names = (turns()[0]?.body?.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(["list_vaults"]);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("a Grok code turn", () => {
  const BOTH = ["session", "each-write"] as const;
  const ready = () => grokEntry({ codeTurns: true, approvals: [...BOTH], delegateCoding: false });
  const GIT = { authorName: "Ada", authorEmail: "ada@example.test" };
  const SHA = "a".repeat(40);

  it("codeTurns true sends the code body, and never live, helpers, helperEfforts or delegateCoding", async () => {
    const { client, turns } = setup({ hello: "custom", customEngines: [ready()] });
    await client.sendTurn(U, {
      thread: "T",
      engine: "grok",
      mode: "code",
      approval: "session",
      project: "app",
      model: "grok-4",
      effort: "max",
      gitIdentity: GIT,
      live: true,
      delegateCoding: false,
    });
    expect(turns()[0]?.body).toEqual({
      prompt: "hi",
      history: "",
      system: "S",
      tools: [TOOL("list_vaults")],
      mode: "code",
      approval: "session",
      project: "app",
      model: "grok-4",
      effort: "max",
      gitIdentity: GIT,
      engine: "grok",
    });
  });

  it("each-write is sent when the entry lists it, and is refused when it does not", async () => {
    const allowed = setup({ hello: "custom", customEngines: [ready()] });
    await allowed.client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", approval: "each-write", project: "app", model: "grok-4", gitIdentity: GIT });
    expect(allowed.turns()[0]?.body).toEqual({
      prompt: "hi",
      history: "",
      system: "S",
      tools: [TOOL("list_vaults")],
      mode: "code",
      approval: "each-write",
      project: "app",
      model: "grok-4",
      gitIdentity: GIT,
      engine: "grok",
    });

    const refused = setup({ hello: "custom", customEngines: [grokEntry({ codeTurns: true, approvals: ["session"] })] });
    await expect(refused.client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", approval: "each-write" })).rejects.toMatchObject({
      name: "ClaudeCodeBridgeError",
      status: 400,
      message: GROK_NO_EACH_WRITE,
    });
    expect(refused.turns()).toEqual([]);
    expect(refused.calls.some((c) => c.url === CONTEXT_URL)).toBe(false);
  });

  it.each([
    ["codeTurns false", grokEntry({ codeTurns: false }), GROK_CODE_NEEDS_UPDATE],
    ["codeTurns missing", (() => { const e = grokEntry(); delete (e as { codeTurns?: unknown }).codeTurns; return e; })(), GROK_NOT_READY_ON_BRIDGE],
    ["not ready", grokEntry({ ready: false, reason: "Grok is not signed in." }), GROK_NOT_READY_ON_BRIDGE],
  ] as const)("%s is refused and no turn request is made", async (_name, entry, message) => {
    const { client, calls, turns } = setup({ hello: "custom", customEngines: [entry] });
    await expect(client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", approval: "each-write", model: "grok-4" })).rejects.toMatchObject({
      name: "ClaudeCodeBridgeError",
      status: 400,
      message,
    });
    expect(turns()).toEqual([]);
    expect(calls.some((c) => c.url === CONTEXT_URL)).toBe(false);
  });

  it("a hello that changes to codeTurns false between two sends refuses the second and makes no second turn request", async () => {
    let codeTurns = true;
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    const client = createClaudeCodeClient({
      principal: PRINCIPAL,
      platformOrigin: PLATFORM,
      bridgeUrl: BRIDGE,
      getAuthHeaders: async () => ({}),
      storage: memoryStorage(),
    });
    client.save("s3cret");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, body });
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("list_vaults")] });
      if (url === `${BRIDGE}/v1/hello`) {
        return json(200, {
          bridge: "gilb-claude-code-bridge",
          build: "0.12.0",
          update: { supported: true, supervised: false, canWrite: true, busy: false },
          engines: [grokEntry({ codeTurns, approvals: ["session"], delegateCoding: false })],
        });
      }
      if (url === `${BRIDGE}/v1/turn`) {
        return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }]]);
      }
      throw new Error(`unexpected ${url}`);
    });
    await client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", model: "grok-4" });
    codeTurns = false;
    await expect(client.sendTurn(U, { thread: "T2", engine: "grok", mode: "code", model: "grok-4" })).rejects.toMatchObject({
      status: 400,
      message: GROK_CODE_NEEDS_UPDATE,
    });
    expect(calls.filter((c) => c.url === `${BRIDGE}/v1/turn`)).toHaveLength(1);
  });

  it("an approval question on the stream is answered yes and no", async () => {
    const ASK: [string, unknown] = ["approval_request", { id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files" }];
    const posts: Record<string, unknown>[] = [];
    const asked: unknown[] = [];
    const run = async (allow: boolean) => {
      const client = createClaudeCodeClient({
        principal: PRINCIPAL,
        platformOrigin: PLATFORM,
        bridgeUrl: BRIDGE,
        getAuthHeaders: async () => ({}),
        storage: memoryStorage(),
      });
      client.save("s3cret");
      vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
        const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
        if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("list_vaults")] });
        if (url === `${BRIDGE}/v1/hello`) {
          return json(200, {
            bridge: "gilb-claude-code-bridge",
            build: "0.12.0",
            update: { supported: true, supervised: false, canWrite: true, busy: false },
            engines: [ready()],
          });
        }
        if (url === `${BRIDGE}/v1/turn`) {
          return sse([["start", { ok: true, turnId: "t1" }], ASK, ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }]]);
        }
        if (url === `${BRIDGE}/v1/approval`) {
          posts.push(body ?? {});
          return json(200, { ok: true });
        }
        throw new Error(`unexpected ${url}`);
      });
      await client.sendTurn(U, {
        thread: "T",
        engine: "grok",
        mode: "code",
        approval: "each-write",
        onApproval: (req) => {
          asked.push(req);
          return Promise.resolve(allow);
        },
      });
    };
    await run(true);
    await run(false);
    expect(asked).toEqual([
      { id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files" },
      { id: "aaaaaaaaaaaaaaaa", tool: "Bash", summary: "ls", detail: "List files" },
    ]);
    expect(posts).toEqual([
      { turnId: "t1", id: "aaaaaaaaaaaaaaaa", allow: true },
      { turnId: "t1", id: "aaaaaaaaaaaaaaaa", allow: false },
    ]);
  });

  it("a hand-off of a code turn carries approvals 1 and the parent call id; its question reaches onApproval", async () => {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    const asked: Record<string, unknown>[] = [];
    const client = createClaudeCodeClient({
      principal: PRINCIPAL,
      platformOrigin: PLATFORM,
      bridgeUrl: BRIDGE,
      getAuthHeaders: async () => ({}),
      storage: memoryStorage(),
    });
    client.save("s3cret");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, body });
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("run_named_role")] });
      if (url === TOOL_URL) {
        return json(200, body?.name === "hop_done" ? { result: "{}" } : { hop: { id: "h1", via: "run_named_role", role: "Agent.Coder", task: "do it", system: "You are Agent.Coder.", tools: [], answer: { role: "Agent.Coder" } } });
      }
      if (url === `${BRIDGE}/v1/hello`) {
        return json(200, {
          bridge: "gilb-claude-code-bridge",
          build: "0.12.0",
          update: { supported: true, supervised: false, canWrite: true, busy: false },
          engines: [ready()],
        });
      }
      if (url === `${BRIDGE}/v1/turn`) {
        if (body?.parentTurnId !== undefined) {
          return sse([
            ["start", { ok: true, turnId: "n1" }],
            ["approval_request", { id: "bbbbbbbbbbbbbbbb", tool: "Write", summary: "a.txt" }],
            ["message", { role: "assistant", content: "nested", model: "grok-4" }],
          ]);
        }
        return sse([
          ["start", { ok: true, turnId: "t1" }],
          ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }],
          ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }],
        ]);
      }
      if (url === `${BRIDGE}/v1/approval`) return json(200, { ok: true });
      return json(200, {});
    });
    await client.sendTurn(U, {
      thread: "T",
      engine: "grok",
      mode: "code",
      approval: "each-write",
      onApproval: (req) => {
        asked.push(req as unknown as Record<string, unknown>);
        return Promise.resolve(true);
      },
    });
    const nested = calls.find((c) => c.url === `${BRIDGE}/v1/turn` && c.body?.parentTurnId !== undefined)?.body;
    expect(nested).toMatchObject({ parentTurnId: "t1", parentCallId: "c1", approvals: 1, prompt: "do it" });
    expect(nested).not.toHaveProperty("engine");
    expect(nested).not.toHaveProperty("mode");
    expect(asked).toEqual([{ id: "bbbbbbbbbbbbbbbb", tool: "Write", summary: "a.txt", hop: true, role: "Agent.Coder" }]);
    const posted = calls.find((c) => c.url === `${BRIDGE}/v1/approval`)?.body;
    expect(posted).toEqual({ turnId: "n1", id: "bbbbbbbbbbbbbbbb", allow: true });
  });

  it("git_saved and files_changed on the stream reach the handlers", async () => {
    const evs: { event: string; data: unknown }[] = [];
    const client = createClaudeCodeClient({
      principal: PRINCIPAL,
      platformOrigin: PLATFORM,
      bridgeUrl: BRIDGE,
      getAuthHeaders: async () => ({}),
      storage: memoryStorage(),
    });
    client.save("s3cret");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [TOOL("list_vaults")] });
      if (url === `${BRIDGE}/v1/hello`) {
        return json(200, {
          bridge: "gilb-claude-code-bridge",
          build: "0.12.0",
          update: { supported: true, supervised: false, canWrite: true, busy: false },
          engines: [ready()],
        });
      }
      if (url === `${BRIDGE}/v1/turn`) {
        return sse([
          ["start", { ok: true, turnId: "t1" }],
          ["files_changed", { added: ["a.txt"], changed: [], removed: [], addedCount: 1, changedCount: 0, removedCount: 0, truncated: false }],
          ["git_saved", { commit: SHA, files: ["a.txt"], skipped: [], pushed: "no-link" }],
          ["message", { role: "assistant", content: "done", model: "grok-4", engine: "grok" }],
        ]);
      }
      throw new Error(`unexpected ${url}`);
    });
    await client.sendTurn(U, { thread: "T", engine: "grok", mode: "code", onEvent: (e) => evs.push(e) });
    expect(evs).toContainEqual({ event: "files_changed", data: { added: ["a.txt"], changed: [], removed: [], addedCount: 1, changedCount: 0, removedCount: 0, truncated: false } });
    expect(evs).toContainEqual({ event: "git_saved", data: { commit: SHA, files: ["a.txt"], skipped: [], pushed: "no-link" } });
  });
});
