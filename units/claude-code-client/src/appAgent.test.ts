// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { AppAgentError, agentRefusalOf, findAppAgent, NOT_YOUR_AGENT } from "./appAgent";
import { ClaudeCodePlatformError, createClaudeCodeClient } from "./client";

const VAULT = "https://agents.example.test/vault";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const row = (id: string, body: Record<string, unknown>) => ({ entity: `${VAULT}/e/${id}`, typeUri: "https://x.example.test/t/Procedure", body });

describe("findAppAgent", () => {
  it("lists the Procedures of the vault as the person and returns the record address of the named one", async () => {
    const f = vi.fn(async () => json(200, { complete: true, records: [row("p1", { unitTag: "Agent.Other" }), row("p2", { unitTag: "Agent.MyApp" })] }));
    expect(await findAppAgent({ fetch: f, appVault: VAULT, name: "Agent.MyApp" })).toBe(`${VAULT}/e/p2`);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://agents.example.test/lws/vault/${encodeURIComponent(VAULT)}/records?type=Procedure&include=body`);
    expect(init.method).toBe("GET");
  });
  it("reads every page", async () => {
    const f = vi.fn(async (url: string) =>
      url.includes("offset=2")
        ? json(200, { complete: true, records: [row("p3", { "a:unitTag": "Agent.MyApp" })] })
        : json(200, { complete: false, nextOffset: 2, records: [row("p1", { unitTag: "A" }), row("p2", { unitTag: "B" })] }),
    );
    expect(await findAppAgent({ fetch: f, appVault: VAULT, name: "Agent.MyApp" })).toBe(`${VAULT}/e/p3`);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("takes the title when a Procedure has no tag, and ignores case when the exact name is not there", async () => {
    const f = async () => json(200, { complete: true, records: [row("p1", { title: "Helper" })] });
    expect(await findAppAgent({ fetch: f, appVault: VAULT, name: "helper" })).toBe(`${VAULT}/e/p1`);
  });
  it("says what the person can see when the name is not there", async () => {
    const f = async () => json(200, { complete: true, records: [row("p1", { unitTag: "Agent.A" }), row("p2", { unitTag: "Agent.B" })] });
    const e = await findAppAgent({ fetch: f, appVault: VAULT, name: "Agent.Nope" }).catch((x) => x);
    expect(e).toBeInstanceOf(AppAgentError);
    expect(e).toMatchObject({ reason: "not-found" });
    expect(e.message).toContain("Agent.A, Agent.B");
  });
  it("says so when a vault holds no Procedure the person can see", async () => {
    const e = await findAppAgent({ fetch: async () => json(200, { complete: true, records: [] }), appVault: VAULT, name: "Agent.A" }).catch((x) => x);
    expect(e).toMatchObject({ reason: "not-found" });
    expect(e.message).toContain("no agent");
  });
  it("refuses two agents with the same name instead of choosing one", async () => {
    const f = async () => json(200, { complete: true, records: [row("p1", { unitTag: "Agent.A" }), row("p2", { unitTag: "Agent.A" })] });
    await expect(findAppAgent({ fetch: f, appVault: VAULT, name: "Agent.A" })).rejects.toMatchObject({ reason: "ambiguous" });
  });
  it("a 403 is 'forbidden' with the sentence that says the owner must make the agent available", async () => {
    const e = await findAppAgent({ fetch: async () => json(403, { error: "forbidden" }), appVault: VAULT, name: "Agent.A" }).catch((x) => x);
    expect(e).toMatchObject({ reason: "forbidden", status: 403 });
    expect(e.message).toContain("make the agent available to you");
    expect(e.message).toContain("set_app_agent_access");
  });
  it("another error keeps the platform's own sentence", async () => {
    const e = await findAppAgent({ fetch: async () => json(500, { message: "The vault is busy, try again." }), appVault: VAULT, name: "Agent.A" }).catch((x) => x);
    expect(e).toMatchObject({ reason: "unreadable", status: 500, message: "The vault is busy, try again." });
  });
  it("a request that fails is 'unreadable', never an empty list", async () => {
    const e = await findAppAgent({ fetch: async () => Promise.reject(new Error("offline")), appVault: VAULT, name: "Agent.A" }).catch((x) => x);
    expect(e).toMatchObject({ reason: "unreadable" });
    expect(e.message).toContain("offline");
  });
  it("a list that never ends is 'unreadable'", async () => {
    let n = 0;
    const f = async () => json(200, { complete: false, nextOffset: ++n, records: [row(`p${n}`, { unitTag: "X" })] });
    await expect(findAppAgent({ fetch: f, appVault: VAULT, name: "Agent.A" })).rejects.toMatchObject({ reason: "unreadable" });
  });
  it("checks its input before any request", async () => {
    const f = vi.fn();
    await expect(findAppAgent({ fetch: f, appVault: VAULT, name: " " })).rejects.toThrow(/name/);
    await expect(findAppAgent({ fetch: f, appVault: "nope", name: "A" })).rejects.toThrow(/appVault/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("the platform's refusal of a picked agent reaches the app as a readable error", () => {
  const REASONS = [
    "that agent's steps could not be read as you: its owner must share the whole vault, not only the agent",
    "that record could not be read as you",
  ];
  for (const reason of REASONS) {
    it(`sendTurn throws "${reason.slice(0, 30)}..." with its code, and agentRefusalOf returns the sentence`, async () => {
      const fetchMock = vi.fn(async () => json(400, { error: NOT_YOUR_AGENT, message: reason }));
      vi.stubGlobal("fetch", fetchMock);
      try {
        const client = createClaudeCodeClient({ principal: "p", platformOrigin: "https://platform.example.test", bridgeUrl: "http://127.0.0.1:47900", getAuthHeaders: () => ({}) });
        client.save("s3cret");
        const e = await client.sendTurn([{ role: "user", content: "x" }], { thread: "T", agentEntry: `${VAULT}/e/p1` }).catch((x) => x);
        expect(e).toBeInstanceOf(ClaudeCodePlatformError);
        expect(e).toMatchObject({ status: 400, code: "NotYourAgent", message: reason });
        expect(agentRefusalOf(e)).toBe(reason);
        const sent = fetchMock.mock.calls.map((c) => c as unknown as [string, RequestInit]).find(([u]) => u.endsWith("/base/ai/claude-code/context"));
        expect(JSON.parse(String(sent![1].body))).toMatchObject({ agentEntry: `${VAULT}/e/p1` });
      } finally {
        vi.unstubAllGlobals();
      }
    });
  }
  it("agentRefusalOf is null for every other error", () => {
    expect(agentRefusalOf(new Error("x"))).toBeNull();
    expect(agentRefusalOf(new ClaudeCodePlatformError(500, "The agent could not answer (HTTP 500)."))).toBeNull();
    expect(agentRefusalOf(null)).toBeNull();
  });
});
