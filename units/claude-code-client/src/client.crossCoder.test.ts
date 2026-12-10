// MX2a: a coding helper on the OTHER engine. `helpers.coding` may be `{ engine, model }`. The client refuses a bad one before any request, and sends a cross-engine
// coder only when the hello's `crossCoder` lists the pair. A same-engine object is the plain model string: the body is byte for byte what it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  createClaudeCodeClient,
  CROSS_CODER_UNKNOWN,
  CROSS_CODER_NOT_CODE,
  CROSS_CODER_NOT_READY,
  CROSS_CODER_MODEL,
  CROSS_CODER_FILES_ONLY,
  CROSS_CODER_EACH_WRITE,
  CROSS_CODER_NOT_YET,
} from "./client";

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
const claudeEntry = (over: Record<string, unknown> = {}) => ({ id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: ALL.map((id) => ({ id, label: id })), efforts: ["low"], codeTurns: true, images: true, delegateCoding: true, ...over });
const codexEntry = (over: Record<string, unknown> = {}) => ({ id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: [{ id: "gpt-fake-a", label: "A", default: true }, { id: "gpt-fake-b", label: "B" }], efforts: ["low"], codeTurns: true, images: false, delegateCoding: true, installed: true, version: "1.0.0", supported: true, account: "chatgpt", ...over });

interface Hello { engines?: unknown; crossCoder?: unknown; codeMode?: unknown; down?: boolean }
const bridge = (h: Hello = {}) => {
  const calls: { url: string; init: RequestInit }[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
    if (url === `${BRIDGE}/v1/hello`) {
      if (h.down) throw new TypeError("connection refused");
      return json(200, {
        bridge: "gilb-claude-code-bridge", build: "0.8.6", codeTurns: true, workspace: true, options: HELLO_OPTIONS,
        ...("codeMode" in h ? { codeMode: h.codeMode } : { codeMode: "full" }),
        engines: "engines" in h ? h.engines : [claudeEntry(), codexEntry()],
        ...("crossCoder" in h ? { crossCoder: h.crossCoder } : {}),
      });
    }
    if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m" }]]);
    throw new Error(`unexpected ${url}`);
  });
  return calls;
};
const turnCall = (calls: { url: string; init: RequestInit }[]) => calls.find((c) => c.url === `${BRIDGE}/v1/turn`);
const turnBody = (calls: { url: string; init: RequestInit }[]) => JSON.parse(String(turnCall(calls)!.init.body)) as Record<string, unknown>;
const U = [{ role: "user" as const, content: "hi" }];
const CODEX_CODER = { engine: "codex", model: "gpt-fake-a" };
const CLAUDE_CODER = { engine: "claude", model: "sonnet" };

/** The refusal comes before any request that starts work: no context fetch, no turn POST. */
async function refused(opts: Record<string, unknown>, sentence: string, hello: Hello = {}) {
  const calls = bridge(hello);
  await expect(client.sendTurn(U, { thread: "T", ...opts } as never), JSON.stringify(opts)).rejects.toMatchObject({ status: 400, message: sentence });
  expect(calls.some((c) => c.url === CONTEXT_URL)).toBe(false);
  expect(turnCall(calls)).toBeUndefined();
}

describe("MX2a: each refusal, with the exact sentence and no request", () => {
  it("the sentences are the ones the brief fixes", () => {
    expect([CROSS_CODER_UNKNOWN, CROSS_CODER_NOT_CODE, CROSS_CODER_NOT_READY, CROSS_CODER_MODEL, CROSS_CODER_FILES_ONLY, CROSS_CODER_EACH_WRITE, CROSS_CODER_NOT_YET]).toEqual([
      "Unknown AI for the coding helper.",
      "A coding helper from the other AI needs a code turn in a folder.",
      "The coding helper's AI is not ready on this computer.",
      "That model is not offered by the coding helper's AI.",
      "A coding helper from the other AI cannot run in files-only mode.",
      "Codex can be the coding helper only when the folder is allowed for the session, not change by change.",
      "This bridge cannot yet run the coding helper on the other AI.",
    ]);
  });
  it("CROSS_CODER_UNKNOWN: an engine the client does not know, another key, or no engine; no hello is asked", async () => {
    for (const coding of [{ engine: "gemini", model: "x" }, { engine: "codex", model: "gpt-fake-a", extra: 1 }, { model: "gpt-fake-a" }, { engine: 3, model: "x" }]) {
      const calls = bridge();
      await expect(client.sendTurn(U, { thread: "T", mode: "code", helpers: { coding } } as never)).rejects.toMatchObject({ status: 400, message: CROSS_CODER_UNKNOWN });
      expect(calls).toEqual([]);
    }
  });
  it("CROSS_CODER_NOT_CODE: a chat turn; no request at all", async () => {
    const calls = bridge();
    await expect(client.sendTurn(U, { thread: "T", helpers: { coding: CODEX_CODER } } as never)).rejects.toMatchObject({ status: 400, message: CROSS_CODER_NOT_CODE });
    expect(calls).toEqual([]);
  });
  it("CROSS_CODER_NOT_READY: the coder's engine is missing, not ready, or lacks code turns or delegateCoding, or the hello is down", async () => {
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry()] });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry(), codexEntry({ ready: false })] });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry(), codexEntry({ codeTurns: false })] });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry(), codexEntry({ delegateCoding: false })] });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { engines: undefined });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_READY, { down: true });
    await refused({ mode: "code", engine: "codex", helpers: { coding: CLAUDE_CODER } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry({ ready: false }), codexEntry()] });
  });
  it("CROSS_CODER_MODEL: a model the coder's engine does not list, a model that is not text", async () => {
    await refused({ mode: "code", helpers: { coding: { engine: "codex", model: "gpt-not-listed" } } }, CROSS_CODER_MODEL);
    await refused({ mode: "code", helpers: { coding: { engine: "codex", model: "sonnet" } } }, CROSS_CODER_MODEL);
    await refused({ mode: "code", helpers: { coding: { engine: "codex", model: 7 } } }, CROSS_CODER_MODEL);
    await refused({ mode: "code", helpers: { coding: { engine: "codex" } } }, CROSS_CODER_MODEL);
    await refused({ mode: "code", engine: "codex", helpers: { coding: { engine: "claude", model: "gpt-fake-a" } } }, CROSS_CODER_MODEL);
  });
  it("CROSS_CODER_FILES_ONLY: the hello says the folder mode is files only", async () => {
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_FILES_ONLY, { codeMode: "files-only" });
    await refused({ mode: "code", engine: "codex", helpers: { coding: CLAUDE_CODER } }, CROSS_CODER_FILES_ONLY, { codeMode: "files-only" });
  });
  it("CROSS_CODER_EACH_WRITE: a Codex coder with approval change by change", async () => {
    await refused({ mode: "code", approval: "each-write", helpers: { coding: CODEX_CODER } }, CROSS_CODER_EACH_WRITE);
  });
  it("CROSS_CODER_NOT_YET: every check passes but the hello lists no pair: [] and a missing field are the same; a pair for the other direction does not count", async () => {
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_YET, { crossCoder: [] });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_YET, {});
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_YET, { crossCoder: "claude>codex" });
    await refused({ mode: "code", helpers: { coding: CODEX_CODER } }, CROSS_CODER_NOT_YET, { crossCoder: ["codex>claude"] });
    await refused({ mode: "code", engine: "codex", helpers: { coding: CLAUDE_CODER } }, CROSS_CODER_NOT_YET, { crossCoder: ["claude>codex"] });
  });
  it("the checks run in the order: unknown, not code, not ready, model, files-only, each-write, not yet", async () => {
    // each-write AND files-only: files-only first. A bad model AND each-write: the model first. Not ready AND a bad model: not ready first.
    await refused({ mode: "code", approval: "each-write", helpers: { coding: CODEX_CODER } }, CROSS_CODER_FILES_ONLY, { codeMode: "files-only" });
    await refused({ mode: "code", approval: "each-write", helpers: { coding: { engine: "codex", model: "nope" } } }, CROSS_CODER_MODEL);
    await refused({ mode: "code", approval: "each-write", helpers: { coding: { engine: "codex", model: "nope" } } }, CROSS_CODER_NOT_READY, { engines: [claudeEntry()] });
    await refused({ mode: "code", approval: "each-write", helpers: { coding: CODEX_CODER } }, CROSS_CODER_EACH_WRITE, { crossCoder: [] });
  });
});

describe("MX2a: a pair the hello lists is sent as the object", () => {
  it("claude>codex listed: the turn carries helpers.coding as { engine, model }, with writing and reading in the kinds' order", async () => {
    const calls = bridge({ crossCoder: ["claude>codex"] });
    await client.sendTurn(U, { thread: "T", mode: "code", helpers: { reading: "haiku", coding: CODEX_CODER, writing: "opus" } } as never);
    const body = turnBody(calls);
    expect(body.helpers).toEqual({ coding: CODEX_CODER, writing: "opus", reading: "haiku" });
    expect(Object.keys(body.helpers as object)).toEqual(["coding", "writing", "reading"]);
    expect(body).not.toHaveProperty("engine");
  });
  it("codex>claude listed: a Codex code turn carries the Claude coder object and no delegateCoding", async () => {
    const calls = bridge({ crossCoder: ["codex>claude"] });
    await client.sendTurn(U, { thread: "T", mode: "code", engine: "codex", helpers: { coding: CLAUDE_CODER } } as never);
    const body = turnBody(calls);
    expect(body).toMatchObject({ engine: "codex", mode: "code", helpers: { coding: CLAUDE_CODER } });
    expect(body).not.toHaveProperty("delegateCoding");
  });
  it("a reply may name the coder as an object, and a malformed one is dropped", async () => {
    const reply = async (helpers: unknown) => {
      fetchMock.mockImplementation(async (url: string) => {
        if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
        if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m", helpers }]]);
        throw new Error(`unexpected ${url}`);
      });
      return client.sendTurn(U, { thread: "T" } as never);
    };
    expect((await reply({ coding: CODEX_CODER, writing: "opus" })).helpers).toEqual({ coding: CODEX_CODER, writing: "opus" });
    expect((await reply({ coding: { engine: "gemini", model: "x" }, writing: "opus" })).helpers).toEqual({ writing: "opus" });
    expect((await reply({ coding: { engine: "codex", model: 5 } })).helpers).toBeUndefined();
  });
});

describe("MX2a: the hello's crossCoder", () => {
  it("is kept as the well-formed pairs; an older bridge has none, and the field is then absent", async () => {
    bridge({ crossCoder: [] });
    expect((await client.bridgeInfo()).crossCoder).toEqual([]);
    bridge({ crossCoder: ["claude>codex", "codex>claude", "claude>claude", 5, "x"] });
    expect((await client.bridgeInfo()).crossCoder).toEqual(["claude>codex", "codex>claude"]);
    bridge();
    expect((await client.bridgeInfo()).crossCoder).toBeUndefined();
    bridge({ crossCoder: "claude>codex" });
    expect((await client.bridgeInfo()).crossCoder).toBeUndefined();
  });
});

describe("MX2a: same-engine bodies are byte for byte what they were", () => {
  // The four bodies below were written down from the client before this batch (the string form), then compared with this client's output for the string AND the object form.
  const CLAUDE_CODE_BODY = '{"prompt":"hi","history":"","system":"S","tools":[],"mode":"code","approval":"session","helpers":{"coding":"sonnet","writing":"opus"}}';
  const CLAUDE_CHAT_BODY = '{"prompt":"hi","history":"","system":"S","tools":[],"helpers":{"writing":"opus","reading":"haiku"}}';
  const CODEX_CODE_BODY = '{"prompt":"hi","history":"","system":"S","tools":[],"mode":"code","approval":"session","helpers":{"coding":"gpt-fake-a"},"engine":"codex"}';
  const CODEX_CHAT_BODY = '{"prompt":"hi","history":"","system":"S","tools":[],"engine":"codex"}';
  const send = async (opts: Record<string, unknown>, hello: Hello = {}) => {
    const calls = bridge(hello);
    await client.sendTurn(U, { thread: "T", ...opts } as never);
    return String(turnCall(calls)!.init.body);
  };
  it("Claude code turn: the string form and the object form are the same text, and it is the pinned one", async () => {
    const a = await send({ mode: "code", helpers: { coding: "sonnet", writing: "opus" } });
    const b = await send({ mode: "code", helpers: { coding: { engine: "claude", model: "sonnet" }, writing: "opus" } });
    expect(b).toBe(a);
    expect(a).toBe(CLAUDE_CODE_BODY);
  });
  it("Claude chat turn: unchanged", async () => {
    const a = await send({ helpers: { writing: "opus", reading: "haiku" } });
    expect(a).toBe(CLAUDE_CHAT_BODY);
  });
  it("Codex code turn: the string form and the object form are the same text, and it is the pinned one", async () => {
    const a = await send({ mode: "code", engine: "codex", helpers: { coding: "gpt-fake-a" } });
    const b = await send({ mode: "code", engine: "codex", helpers: { coding: { engine: "codex", model: "gpt-fake-a" } } });
    expect(b).toBe(a);
    expect(a).toBe(CODEX_CODE_BODY);
  });
  it("Codex chat turn: unchanged", async () => {
    const a = await send({ engine: "codex" });
    expect(a).toBe(CODEX_CHAT_BODY);
  });
  it("a same-engine object with a bad model, or on a chat turn, keeps the usual sentences, with no hello asked", async () => {
    for (const [opts, message] of [
      [{ mode: "code", helpers: { coding: { engine: "claude", model: "gpt-9" } } }, "That model is not allowed."],
      [{ helpers: { coding: { engine: "claude", model: "opus" } } }, "helpers.coding is only for code turns."],
    ] as [Record<string, unknown>, string][]) {
      const calls = bridge();
      await expect(client.sendTurn(U, { thread: "T", ...opts } as never)).rejects.toMatchObject({ status: 400, message });
      expect(calls).toEqual([]);
    }
  });
});

describe("MX2a: the client and the bridge keep the same sentences (drift)", () => {
  it("every CROSS_CODER_* constant of the bridge source is the client's, word for word, and the lists are the same names", () => {
    const bridgeText = fs.readFileSync(path.join(__dirname, "..", "..", "claude-code-bridge", "src", "bridge.ts"), "utf8");
    const clientText = fs.readFileSync(path.join(__dirname, "client.ts"), "utf8");
    const take = (text: string) => Object.fromEntries([...text.matchAll(/^export const (CROSS_CODER_[A-Z_]+) = ("(?:[^"\\]|\\.)*");$/gm)].map((m) => [m[1], JSON.parse(m[2]!) as string]));
    const b = take(bridgeText);
    const c = take(clientText);
    expect(Object.keys(b).sort()).toEqual(["CROSS_CODER_EACH_WRITE", "CROSS_CODER_FILES_ONLY", "CROSS_CODER_MODEL", "CROSS_CODER_NOT_CODE", "CROSS_CODER_NOT_READY", "CROSS_CODER_NOT_YET", "CROSS_CODER_UNKNOWN"]);
    expect(c).toEqual(b);
  });
});
