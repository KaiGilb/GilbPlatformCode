// SEC1 F11 (hacker finding): the client never lets a Codex turn run on Claude. A bridge that ignores `engine` (0.8.6 and older) runs Claude and reports "payer person-codex";
// so sendTurn with engine "codex" reads the hello first and refuses, before any request that starts work, when the hello has no Codex entry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, CODEX_NOT_READY_ON_BRIDGE, CROSS_CODER_NOT_READY } from "./client";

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
const claudeEntry = { id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: ALL.map((id) => ({ id, label: id })), efforts: ["low"], codeTurns: true, images: true, delegateCoding: true };
const codexEntry = { id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: [{ id: "gpt-fake-a", label: "A", default: true }], efforts: ["low"], codeTurns: true, images: false, delegateCoding: true, installed: true, version: "0.174.0", supported: true, account: "chatgpt" };

/** `hello`: the hello's body ("old" = a 0.8.6 hello with no `engines`, "down" = the hello fails, "http500" = it answers 500). */
function bridge(hello: "old" | "claude-only" | "both" | "down" | "http500" | "unpaired") {
  const calls: string[] = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url === CONTEXT_URL) return json(200, { system: "S", tools: [] });
    if (url === `${BRIDGE}/v1/hello`) {
      if (hello === "down") throw new TypeError("connection refused");
      if (hello === "http500") return json(500, {});
      return json(200, {
        bridge: "gilb-claude-code-bridge", build: hello === "old" ? "0.8.6" : "0.9.0", codeTurns: true, workspace: true,
        // The paired part of a hello (bridge 0.3.16 and newer): `update`, and `engines` from 0.4.0. An unpaired page gets neither.
        ...(hello === "unpaired" ? {} : { update: { supported: true, supervised: false, canWrite: true, busy: false } }),
        ...(hello === "old" || hello === "unpaired" ? {} : { engines: hello === "both" ? [claudeEntry, codexEntry] : [claudeEntry] }),
      });
    }
    if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["message", { role: "assistant", content: "done", model: "m", engine: "codex" }]]);
    throw new Error(`unexpected ${url}`);
  });
  return calls;
}
const U = [{ role: "user" as const, content: "hi" }];
const posts = (calls: string[]) => calls.filter((c) => c === `POST ${BRIDGE}/v1/turn`);

describe("SEC1 F11 a Codex turn is refused unless the bridge's hello lists Codex", () => {
  it("the sentence is the one the brief fixes", () => {
    expect(CODEX_NOT_READY_ON_BRIDGE).toBe("Codex is not ready on your bridge yet. Check that the bridge is running and up to date, then try again.");
  });

  it.each([["old"], ["claude-only"]] as const)("hello %s (read, no Codex entry): engine codex throws, and no turn POST and no platform call is made", async (hello) => {
    const calls = bridge(hello);
    await expect(client.sendTurn(U, { thread: "T", engine: "codex" })).rejects.toMatchObject({ status: 400, message: CODEX_NOT_READY_ON_BRIDGE });
    expect(posts(calls)).toHaveLength(0);
    expect(calls).not.toContain(`POST ${CONTEXT_URL}`);
    expect(calls.some((c) => c.includes("/v1/turn"))).toBe(false);
  });

  it.each([["down"], ["http500"]] as const)("hello %s (cannot be read): engine codex throws the Codex bridge-not-running sentence, and no turn POST and no platform call is made", async (hello) => {
    const calls = bridge(hello);
    await expect(client.sendTurn(U, { thread: "T", engine: "codex" })).rejects.toMatchObject({ status: 0, message: expect.stringContaining("Codex cannot be reached: the bridge is not running") });
    expect(posts(calls)).toHaveLength(0);
    expect(calls).not.toContain(`POST ${CONTEXT_URL}`);
    expect(calls.some((c) => c.includes("/v1/turn"))).toBe(false);
  });

  it("SEC3 L4: a hello the bridge answered to a page it does not know (no paired part) gives the pairing sentence the Claude turn would give, not CODEX_NOT_READY_ON_BRIDGE", async () => {
    // The page has a stored secret the bridge does not know: the Claude turn says "The bridge no longer knows this pairing" and forgets the secret.
    const calls = bridge("unpaired");
    const claudeSays = "The bridge no longer knows this pairing. Press Connect and enter its new code.";
    await expect(client.sendTurn(U, { thread: "T", engine: "codex" })).rejects.toMatchObject({ status: 401, message: claudeSays });
    expect(localStorage.length).toBe(0);
    expect(posts(calls)).toHaveLength(0);
    // No stored secret at all: the Claude turn says "not connected".
    bridge("unpaired");
    await expect(client.sendTurn(U, { thread: "T", engine: "codex", mode: "code" })).rejects.toMatchObject({ status: 401, message: "Claude Code is not connected. Press Connect." });
    // A paired bridge without Codex still says CODEX_NOT_READY_ON_BRIDGE.
    client.save("s3cret");
    bridge("claude-only");
    await expect(client.sendTurn(U, { thread: "T", engine: "codex" })).rejects.toMatchObject({ status: 400, message: CODEX_NOT_READY_ON_BRIDGE });
  });

  it("a code turn on Codex and a Codex turn with helpers are refused the same way on an old bridge", async () => {
    const calls = bridge("old");
    await expect(client.sendTurn(U, { thread: "T", engine: "codex", mode: "code" })).rejects.toMatchObject({ message: CODEX_NOT_READY_ON_BRIDGE });
    await expect(client.sendTurn(U, { thread: "T", engine: "codex", helpers: { writing: "gpt-fake-a" } })).rejects.toMatchObject({ message: CODEX_NOT_READY_ON_BRIDGE });
    expect(posts(calls)).toHaveLength(0);
  });

  it("a hello that lists Codex lets the turn through, with the engine in the body", async () => {
    const calls = bridge("both");
    const r = await client.sendTurn(U, { thread: "T", engine: "codex" });
    expect(r.content).toBe("done");
    expect(posts(calls)).toHaveLength(1);
  });

  it("engine absent or claude does nothing new: no hello is asked, the turn goes out as before", async () => {
    for (const opts of [{ thread: "T" }, { thread: "T", engine: "claude" as const }]) {
      const calls = bridge("old");
      await client.sendTurn(U, opts);
      expect(calls.filter((c) => c.includes("/v1/hello"))).toEqual([]);
      expect(posts(calls)).toHaveLength(1);
    }
  });

  it("a coding helper that names codex is refused on a bridge with no Codex entry, before any request that starts work", async () => {
    const calls = bridge("old");
    await expect(client.sendTurn(U, { thread: "T", mode: "code", helpers: { coding: { engine: "codex", model: "gpt-fake-a" } } })).rejects.toMatchObject({ message: CROSS_CODER_NOT_READY });
    expect(posts(calls)).toHaveLength(0);
    expect(calls).not.toContain(`POST ${CONTEXT_URL}`);
  });

  it("a nested hand-off turn of a Codex turn is checked again against the hello (a bridge swapped mid-turn)", async () => {
    // First hello lists Codex, so the turn starts; the platform asks for a hand-off; the next hello has no Codex entry: the nested turn is not posted.
    let hellos = 0;
    const calls: string[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === CONTEXT_URL) return json(200, { system: "S", tools: [{ name: "run_named_role", description: "d", inputSchema: { type: "object", properties: {} } }] });
      if (url === `${BRIDGE}/v1/hello`) {
        hellos += 1;
        return json(200, { bridge: "gilb-claude-code-bridge", build: "0.9.0", codeTurns: true, workspace: true, engines: hellos === 1 ? [claudeEntry, codexEntry] : [claudeEntry] });
      }
      if (url === `${BRIDGE}/v1/turn` && init?.body && JSON.parse(String(init.body)).parentTurnId) throw new Error("the nested turn must not be posted");
      if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ["tool_request", { id: "c1", name: "run_named_role", arguments: "{}" }], ["message", { role: "assistant", content: "done", model: "m", engine: "codex" }]]);
      if (url.startsWith(PLATFORM)) {
        const b = JSON.parse(String(init.body)) as { hop?: unknown };
        return json(200, b.hop ? { result: "{}" } : { hop: { id: "h1", via: "x", role: "R", task: "do it", system: "S", tools: [], answer: { role: "R" } } });
      }
      return json(200, {});
    });
    const events: { event: string; data: unknown }[] = [];
    await client.sendTurn(U, { thread: "T", engine: "codex", onEvent: (e) => events.push(e) }).catch(() => undefined);
    expect(hellos).toBeGreaterThanOrEqual(2); // one for the turn, one for the nested turn
    expect(events.some((e) => e.event === "tool" && JSON.stringify(e.data).includes("Codex is not ready"))).toBe(true); // the hand-off failed with the sentence and nothing was posted
    expect(calls.filter((c) => c === `POST ${BRIDGE}/v1/turn`).length).toBe(1);
  });
});
