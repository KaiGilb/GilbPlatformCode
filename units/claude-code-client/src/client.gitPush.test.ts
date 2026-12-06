// GitHubSync Step 3, PR5a (bridge 0.8.2): the push side of the client. Wire shapes come from units/claude-code-bridge/src/bridge.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, type ClaudeCodeStreamEvent } from "./client";

const PLATFORM = "https://platform.example.test";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const BRIDGE = "http://127.0.0.1:47821";
const PRINCIPAL = "https://pelleparafin.example.test/base";
const SESSION = "11111111-2222-4333-8444-555555555555";
const getAuthHeaders = vi.fn(async () => ({ authorization: "DPoP tok", dpop: "p" }));
const mk = () => createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders });
let client = mk();
let fetchMock: ReturnType<typeof vi.fn>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (events: [string, unknown][]) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
beforeEach(() => {
  client = mk();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());
const ANSWER: [string, unknown] = ["message", { role: "assistant", content: "done", model: "m", sessionId: SESSION }];
const C = "a".repeat(40);

/** A code turn whose stream carries `events`; returns what the page's onEvent got. */
async function runTurn(events: [string, unknown][]): Promise<ClaudeCodeStreamEvent[]> {
  client.save("s3cret");
  fetchMock.mockImplementation(async (url: string) => {
    if (url === CONTEXT_URL) return json(200, { system: "s", tools: [] });
    if (url === `${BRIDGE}/v1/turn`) return sse([["start", { ok: true, turnId: "t1" }], ANSWER, ...events]);
    throw new Error(`unexpected ${url}`);
  });
  const evs: ClaudeCodeStreamEvent[] = [];
  await client.sendTurn([{ role: "user", content: "hi" }], { thread: "T", mode: "code", onEvent: (e) => evs.push(e) });
  return evs;
}

describe("git_saved.pushed", () => {
  // Spec: Step.PushGitHub.PR5a.1 — every `pushed` word bridge 0.8.2 sends keeps the git_saved event (it was dropped unless "no-link").
  it("keeps the save for each pushed word of the bridge", async () => {
    const evs = await runTurn(["no-link", "queued", "pushing", "pushed"].map((pushed) => ["git_saved", { commit: C, files: ["a"], skipped: [], pushed }] as [string, unknown]));
    expect(evs.filter((e) => e.event === "git_saved").map((e) => (e.event === "git_saved" ? e.data.pushed : null))).toEqual(["no-link", "queued", "pushing", "pushed"]);
  });

  // Spec: Step.PushGitHub.PR5a.2 — a word from a newer bridge keeps the save and reads "queued" (claims nothing is on GitHub); a bad commit is still dropped.
  it("maps an unknown or missing pushed word to queued, and still drops a malformed save", async () => {
    const evs = await runTurn([
      ["git_saved", { commit: C, files: ["a"], skipped: [], pushed: "elsewhere" }],
      ["git_saved", { commit: C, files: ["b"], skipped: [], pushed: 7 }],
      ["git_saved", { commit: "not-a-sha", files: [], skipped: [], pushed: "pushed" }],
    ]);
    expect(evs.filter((e) => e.event === "git_saved")).toEqual([
      { event: "git_saved", data: { commit: C, files: ["a"], skipped: [], pushed: "queued" } },
      { event: "git_saved", data: { commit: C, files: ["b"], skipped: [], pushed: "queued" } },
    ]);
  });
});
