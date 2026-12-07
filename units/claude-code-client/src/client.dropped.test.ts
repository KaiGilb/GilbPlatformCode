// Client 0.5.3 (bridge 0.8.2; text of "not reachable" extended in 0.5.5). MOCK: a stub fetch plays the bridge and the platform.
//  1  a tool answer the bridge refuses as too large (413) goes back to the model as a tool error for the same call; the turn goes on
//  2  a thrown fetch while /v1/hello answers: status 0 with the "dropped this request" text; hello silent: today's "not reachable" text; the request is never sent again
//  3  a thrown fetch while /v1/hello never answers: the not-reachable text arrives in about 2 s (guards the 1.5 s hello timeout)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCodeBridgeError, createClaudeCodeClient } from "./client";

const PLATFORM = "https://platform.example.test";
const BRIDGE = "http://127.0.0.1:47821";
const DROPPED = "The bridge on this computer is running, but it dropped this request. It may have been too large. Try again with less.";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) => new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const mk = () => createClaudeCodeClient({ principal: "p", platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: async () => ({ authorization: "DPoP tok", dpop: "proof" }) });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("a tool answer the bridge refuses as too large", () => {
  it("goes back as a tool error for the same call and the turn continues", async () => {
    const client = mk();
    client.save("s3cret");
    const toolResults: Record<string, unknown>[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === `${PLATFORM}/base/ai/claude-code/context`) return json(200, { system: "S", tools: [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }], standing: { outcome: "loaded", group: "G", vault: "V", textSent: true } });
      if (url === `${BRIDGE}/v1/turn`) return sse([["start", { turnId: "t1" }], ["tool_request", { id: "c1", name: "list_vaults", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "m" }]]);
      if (url === `${PLATFORM}/base/ai/claude-code/tool`) return json(200, { result: JSON.stringify({ big: "x".repeat(100) }) });
      if (url === `${BRIDGE}/v1/tool-result`) {
        toolResults.push(JSON.parse(String(init.body)));
        return toolResults.length === 1 ? json(413, { error: "The request is larger than 2 MB.", code: "TooLarge" }) : json(200, { ok: true });
      }
      throw new Error(`unexpected ${url}`);
    });
    const reply = await client.sendTurn([{ role: "user", content: "read it all" }], { thread: "T", agent: "Jackfruit" });
    expect(reply.content).toBe("done");
    expect(toolResults).toHaveLength(2);
    expect(toolResults[0]).toMatchObject({ turnId: "t1", id: "c1", isError: false });
    expect(toolResults[1]).toMatchObject({ turnId: "t1", id: "c1", isError: true });
    expect(JSON.parse(String(toolResults[1]!.result)).error).toBe("The tool's answer was larger than the bridge takes (2 MB). Ask for less, for example one record or one page at a time.");
  });
});

describe("a dropped request", () => {
  const postCalls = () => fetchMock.mock.calls.filter(([u, i]) => u === `${BRIDGE}/v1/actions/requests` && (i as RequestInit).method === "POST").length;
  it("with the bridge answering /v1/hello: status 0 and the dropped text; the request is not sent again", async () => {
    const client = mk();
    client.save("s3cret");
    fetchMock.mockImplementation(async (url: string) => {
      if (url === `${BRIDGE}/v1/hello`) return json(200, { bridge: "gilb-claude-code-bridge" });
      throw new TypeError("Failed to fetch");
    });
    const e = (await client.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e).toBeInstanceOf(ClaudeCodeBridgeError);
    expect(e.status).toBe(0);
    expect(e.message).toBe(DROPPED);
    expect(postCalls()).toBe(1);
  });
  it("with /v1/hello silent: today's not-reachable text; one request only", async () => {
    const client = mk();
    client.save("s3cret");
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const e = (await client.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    expect(e.status).toBe(0);
    expect(e.message).toMatch(/^The Claude Code bridge is not reachable on this computer\./);
    expect(postCalls()).toBe(1);
  });
  it("with /v1/hello that never answers (settles only on abort): today's not-reachable text within about 2 s (the ask waits 1.5 s, not longer)", async () => {
    const client = mk();
    client.save("s3cret");
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === `${BRIDGE}/v1/hello`) {
        return new Promise<Response>((_res, rej) => {
          const s = init?.signal;
          if (s?.aborted) return rej(new DOMException("aborted", "AbortError"));
          s?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
        });
      }
      throw new TypeError("Failed to fetch");
    });
    const t0 = Date.now();
    const e = (await client.bridgePost("/v1/actions/requests", {}).catch((x) => x)) as ClaudeCodeBridgeError;
    const took = Date.now() - t0;
    expect(e.status).toBe(0);
    expect(e.message).toMatch(/^The Claude Code bridge is not reachable on this computer\./);
    expect(took).toBeGreaterThanOrEqual(1300);
    expect(took).toBeLessThan(2500);
    expect(postCalls()).toBe(1);
  });
});
