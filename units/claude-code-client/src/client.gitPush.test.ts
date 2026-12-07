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

// A token as GitHub issues one: only letters, digits and `_`, long enough for the bridge (20 to 2048 chars).
const TOKEN = "ghs_SECRETtokenValue0123456789abcdef";
const TOKEN_REQ = { project: "app", token: TOKEN, expiresAt: "2026-12-06T13:00:00Z", repo: { id: 4242, fullName: "octo/demo" } };
/** Every text a caller could see: the error's own text and the console. */
function leaks(spies: ReturnType<typeof vi.spyOn>[], err?: unknown): boolean {
  const seen = [err instanceof Error ? `${err.name} ${err.message} ${String(err.stack ?? "").split("\n")[0]}` : "", ...spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(" ")))];
  return seen.some((t) => t.includes(TOKEN));
}

describe("pushToken", () => {
  // Spec: Step.PushGitHub.PR5a.6 — POST /v1/git/push/token with exactly {project, token, expiresAt, repo:{id, fullName}} (the keys bridge.ts pushTokenBodyOf reads, 7747), the pairing secret in the header; 204 is { ok: true }.
  it("posts exactly the body the bridge reads and answers ok on 204", async () => {
    client.save("s3cret");
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    // An extra key the caller holds must not reach the bridge, which refuses unknown keys.
    const res = await client.pushToken({ ...TOKEN_REQ, extra: 1 } as typeof TOKEN_REQ);
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BRIDGE}/v1/git/push/token`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "content-type": "application/json", "x-bridge-secret": "s3cret" });
    expect(JSON.parse(String(init.body))).toEqual({ project: "app", token: TOKEN, expiresAt: "2026-12-06T13:00:00Z", repo: { id: 4242, fullName: "octo/demo" } });
  });

  // Spec: Step.PushGitHub.PR5a.7 — the bridge's refusals come back typed: 400 word, 403 relay-not-allowed (the bridge's own answer, gitPushWorker.test.mjs:920), 404 unknown-project, 409 repo-changed, 422 expired.
  it("returns the bridge's refusals as typed answers", async () => {
    client.save("s3cret");
    const cases: [number, string][] = [[400, "bad-token"], [403, "relay-not-allowed"], [404, "unknown-project"], [409, "repo-changed"], [422, "expired"], [413, "too-large"]];
    for (const [status, error] of cases) {
      fetchMock.mockImplementationOnce(async () => json(status, { error }));
      expect(await client.pushToken(TOKEN_REQ)).toEqual({ ok: false, status, error });
    }
  });

  // Spec: Step.PushGitHub.PR5a.8 — not connected is 401 with no request; the bridge's 401 throws 401; no answer is status 0; a refusal word this client does not know, or no JSON, is 502.
  it("throws for no pairing, a 401, no network and an answer it cannot read", async () => {
    await expect(client.pushToken(TOKEN_REQ)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
    client.save("s3cret");
    fetchMock.mockImplementationOnce(async () => json(401, { error: "Pair first." }));
    await expect(client.pushToken(TOKEN_REQ)).rejects.toMatchObject({ status: 401 });
    fetchMock.mockImplementationOnce(async () => { throw new TypeError(`Failed to fetch ${TOKEN}`); });
    await expect(client.pushToken(TOKEN_REQ)).rejects.toMatchObject({ status: 0 });
    fetchMock.mockImplementationOnce(async () => json(400, { error: "something new" }));
    await expect(client.pushToken(TOKEN_REQ)).rejects.toMatchObject({ status: 502 });
    fetchMock.mockImplementationOnce(async () => new Response("<html>", { status: 500 }));
    await expect(client.pushToken(TOKEN_REQ)).rejects.toMatchObject({ status: 502 });
  });

  // Spec: Step.PushGitHub.PR5a.9 — input of the wrong kind throws 400 before any request.
  it("rejects incomplete input before any request", async () => {
    client.save("s3cret");
    for (const bad of [{ ...TOKEN_REQ, token: "" }, { ...TOKEN_REQ, project: "" }, { ...TOKEN_REQ, expiresAt: 5 }, { ...TOKEN_REQ, repo: { id: "4242", fullName: "o/d" } }, { ...TOKEN_REQ, repo: undefined }, null]) {
      await expect(client.pushToken(bad as never)).rejects.toMatchObject({ status: 400 });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Spec: Step.PushGitHub.PR5a.10 — with the relay window open the token is not sent at all; the answer is the bridge's own 403 relay-not-allowed.
  it("never hands the token to the relay window", async () => {
    client.save("s3cret");
    const win = { closed: false, postMessage: vi.fn(), focus: vi.fn(), close: vi.fn() };
    vi.stubGlobal("open", vi.fn(() => win));
    (window as unknown as { open: unknown }).open = vi.fn(() => win);
    const p = client.openRelay();
    const ev = new Event("message");
    Object.defineProperties(ev, { data: { value: { type: "gilb-bridge-ready", build: "0.1.7" } }, source: { value: win }, origin: { value: BRIDGE } });
    window.dispatchEvent(ev);
    expect(await p).toBe(true);
    expect(await client.pushToken(TOKEN_REQ)).toEqual({ ok: false, status: 403, error: "relay-not-allowed" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(win.postMessage.mock.calls.some((c) => JSON.stringify(c).includes(TOKEN))).toBe(false);
  });

  // Spec: Step.PushGitHub.PR5a.11 — the token is in no thrown error text and no console output, also when the bridge or the network echoes it.
  it("keeps the token out of every error and the console", async () => {
    client.save("s3cret");
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const runs: (() => Promise<unknown>)[] = [
      async () => { fetchMock.mockImplementationOnce(async () => json(400, { error: TOKEN })); return client.pushToken(TOKEN_REQ); },
      async () => { fetchMock.mockImplementationOnce(async () => json(401, { error: TOKEN })); return client.pushToken(TOKEN_REQ); },
      async () => { fetchMock.mockImplementationOnce(async () => { throw new TypeError(`Failed to fetch ${TOKEN}`); }); return client.pushToken(TOKEN_REQ); },
      async () => { fetchMock.mockImplementationOnce(async () => json(500, { message: TOKEN })); return client.pushToken(TOKEN_REQ); },
      async () => client.pushToken({ ...TOKEN_REQ, project: "" }),
    ];
    let threw = 0;
    for (const run of runs) {
      try {
        await run();
      } catch (e) {
        threw++;
        expect(leaks(spies, e)).toBe(false);
      }
    }
    expect(threw).toBe(5);
    expect(leaks(spies)).toBe(false);
    spies.forEach((s) => s.mockRestore());
  });
});

describe("pushStatus", () => {
  // Spec: Step.PushGitHub.PR5a.12 — GET /v1/git/push/status?project=<encoded> with the pairing secret; the status is the bridge's own (made by pushStatusOf) and comes back typed.
  it("reads the status of one project", async () => {
    client.save("s3cret");
    fetchMock.mockImplementation(async () => json(200, REAL_STATUS));
    expect(await client.pushStatus({ project: "my app" })).toEqual(REAL_STATUS);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BRIDGE}/v1/git/push/status?project=my%20app`);
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ "x-bridge-secret": "s3cret" });
    expect(init.body).toBeUndefined();
  });

  // Spec: Step.PushGitHub.PR5a.13 — 401 unpaired, 401 from the bridge, 404 unknown project, no network (0), a malformed answer (502) and a missing project (400) all throw.
  it("throws for 401, 404, no network, a bad answer and bad input", async () => {
    await expect(client.pushStatus({ project: "app" })).rejects.toMatchObject({ status: 401 });
    client.save("s3cret");
    fetchMock.mockImplementationOnce(async () => json(401, { error: "Pair first." }));
    await expect(client.pushStatus({ project: "app" })).rejects.toMatchObject({ status: 401 });
    fetchMock.mockImplementationOnce(async () => json(404, { error: "unknown-project" }));
    await expect(client.pushStatus({ project: "nope" })).rejects.toMatchObject({ status: 404 });
    fetchMock.mockImplementationOnce(async () => { throw new TypeError("Failed to fetch"); });
    await expect(client.pushStatus({ project: "app" })).rejects.toMatchObject({ status: 0 });
    fetchMock.mockImplementationOnce(async () => json(200, { ...REAL_STATUS, state: "weird" }));
    await expect(client.pushStatus({ project: "app" })).rejects.toMatchObject({ status: 502 });
    fetchMock.mockImplementationOnce(async () => json(200, { ...REAL_STATUS, seq: "1" }));
    await expect(client.pushStatus({ project: "app" })).rejects.toMatchObject({ status: 502 });
    const calls = fetchMock.mock.calls.length;
    await expect(client.pushStatus({ project: "" })).rejects.toMatchObject({ status: 400 });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

describe("bridgeInfo options.git.push", () => {
  const hello = (git: unknown) => fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.8.2", options: { models: ["opus"], efforts: ["low"], delegateCoding: true, ...(git === undefined ? {} : { git }) } }));
  // Spec: Step.PushGitHub.PR5a.14 — the hello of bridge 0.8.2 ({ save: true, push: true }, bridge.ts hello) reads push: true; push false, absent or not the literal true reads false; no save leaves git off.
  it("reads push true only from the literal true", async () => {
    hello({ save: true, push: true });
    expect((await client.bridgeInfo()).options?.git).toEqual({ save: true, push: true });
    hello({ save: true, push: false });
    expect((await client.bridgeInfo()).options?.git).toEqual({ save: true, push: false });
    hello({ save: true });
    expect((await client.bridgeInfo()).options?.git).toEqual({ save: true, push: false });
    hello({ save: true, push: "yes" });
    expect((await client.bridgeInfo()).options?.git).toEqual({ save: true, push: false });
    hello({ push: true });
    expect((await client.bridgeInfo()).options).not.toHaveProperty("git");
    hello(undefined);
    expect((await client.bridgeInfo()).options).not.toHaveProperty("git");
  });
});
