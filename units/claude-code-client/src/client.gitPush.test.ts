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

// A status as bridge.ts pushStatusOf (7938-7952) returned it: run on the real bridge source for a linked project with one waiting commit and no token (state, needsToken, tokenHeld as in gitPushWorker.test.mjs:350).
const REAL_STATUS = { project: "app", state: "queued", link: { repoId: 4242, fullName: "octo/demo" }, tokenHeld: false, needsToken: true, head: C, reason: null, pushed: null, pushedHead: null, pushedRef: null, seq: 1, error: null };
const PUSHED_STATUS = { ...REAL_STATUS, state: "pushed", tokenHeld: true, needsToken: false, pushed: { sha: C, ref: "refs/heads/main", at: "2026-12-06T12:00:00.000Z", fallback: false }, pushedHead: C, pushedRef: "refs/heads/main", seq: 2 };
const pushEvents = (evs: ClaudeCodeStreamEvent[]) => evs.filter((e) => e.event.startsWith("git_push"));

describe("push events", () => {
  // Spec: Step.PushGitHub.PR5a.3 — payloads as the bridge sends them (gitPushWorker.test.mjs:347 token request, :350 queued, :458 pushed) reach onEvent typed, so client and bridge shapes are equal. REAL for the status (made by the bridge's own pushStatusOf), MOCK for the stream.
  it("passes the token request, queued and pushed events typed", async () => {
    const evs = await runTurn([
      ["git_push_token_request", { project: "app" }],
      ["git_push_queued", { project: "app", sha: C, reason: "no-token", seq: 1, status: REAL_STATUS }],
      ["git_pushed", { project: "app", sha: C, ref: "refs/heads/main", fallback: false, seq: 2, status: PUSHED_STATUS }],
    ]);
    expect(pushEvents(evs)).toEqual([
      { event: "git_push_token_request", data: { project: "app" } },
      { event: "git_push_queued", data: { project: "app", sha: C, reason: "no-token", seq: 1, status: REAL_STATUS } },
      { event: "git_pushed", data: { project: "app", sha: C, ref: "refs/heads/main", fallback: false, seq: 2, status: PUSHED_STATUS } },
    ]);
  });

  // Spec: Step.PushGitHub.PR5a.4 — git_push_error keeps retry and nextAttemptAt; an unknown failure word reads "unknown", the event is kept.
  it("passes git_push_error and maps an unknown reason to unknown", async () => {
    const evs = await runTurn([
      ["git_push_error", { project: "app", sha: C, reason: "auth", retry: true, seq: 3, status: REAL_STATUS }],
      ["git_push_error", { project: "app", sha: C, reason: "network", retry: true, nextAttemptAt: "2026-12-06T12:05:00.000Z", seq: 4, status: REAL_STATUS }],
      ["git_push_error", { project: "app", sha: C, reason: "from-the-future", retry: false, seq: 5, status: REAL_STATUS }],
    ]);
    expect(pushEvents(evs).map((e) => (e.event === "git_push_error" ? [e.data.reason, e.data.retry, e.data.nextAttemptAt ?? null, e.data.seq] : null))).toEqual([
      ["auth", true, null, 3],
      ["network", true, "2026-12-06T12:05:00.000Z", 4],
      ["unknown", false, null, 5],
    ]);
  });

  // Spec: Step.PushGitHub.PR5a.5 — a malformed push event is dropped without a throw and the turn still ends; a valid one after it is kept.
  it("drops malformed push events and keeps the valid one", async () => {
    const evs = await runTurn([
      ["git_push_token_request", { project: 5 }],
      ["git_push_token_request", {}],
      ["git_push_queued", { project: "app", sha: C, reason: "no-token", seq: 1 }],
      ["git_push_queued", { project: "app", sha: "short", reason: "no-token", seq: 1, status: REAL_STATUS }],
      ["git_push_queued", { project: "app", sha: C, reason: "other", seq: 1, status: REAL_STATUS }],
      ["git_push_queued", { project: "app", sha: C, reason: "backoff", seq: -1, status: REAL_STATUS }],
      ["git_pushed", { project: "app", sha: C, ref: "refs/heads/main", fallback: "no", seq: 2, status: PUSHED_STATUS }],
      ["git_pushed", { project: "app", sha: C, ref: "refs/heads/main", fallback: false, seq: 2, status: { ...PUSHED_STATUS, state: "weird" } }],
      ["git_push_error", { project: "app", sha: C, reason: "auth", retry: "yes", seq: 3, status: REAL_STATUS }],
      ["git_push_queued", { project: "app", sha: C, reason: "stopped", seq: 6, status: REAL_STATUS }],
    ]);
    expect(pushEvents(evs)).toEqual([{ event: "git_push_queued", data: { project: "app", sha: C, reason: "stopped", seq: 6, status: REAL_STATUS } }]);
  });
});
