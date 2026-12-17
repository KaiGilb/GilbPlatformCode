// S-WIN2d-8a (G1): the hello's Codex entry may say `codeInFilesOnly: true` (bridge 0.9.1 on Windows). The client keeps it only when it is exactly `true`; anything else reads as absent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient } from "./client";

const BRIDGE = "http://127.0.0.1:47821";
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const claudeEntry = { id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", models: [{ id: "opus", label: "opus" }], efforts: ["low"], codeTurns: true, images: true, delegateCoding: true };
const codexEntry = { id: "codex", name: "Codex", ready: true, billing: "chatgpt-subscription", models: [{ id: "gpt-fake-a", label: "A", default: true }], efforts: ["low"], codeTurns: true, images: false, delegateCoding: true, installed: true, version: "0.174.0", supported: true, account: "chatgpt" };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

async function codexOf(extra: Record<string, unknown>) {
  const client = createClaudeCodeClient({ principal: "https://p.example.test/base", platformOrigin: "https://platform.example.test", bridgeUrl: BRIDGE, getAuthHeaders: async () => ({ authorization: "DPoP t", dpop: "p" }) });
  client.save("s3cret");
  fetchMock.mockImplementation(async () => json({ bridge: "gilb-claude-code-bridge", build: "0.9.1", codeTurns: true, workspace: true, update: { supported: true, supervised: false, canWrite: true, busy: false }, engines: [claudeEntry, { ...codexEntry, ...extra }] }));
  const info = await client.bridgeInfo();
  return info.engines?.find((e) => e.id === "codex");
}

describe("hello engines: codeInFilesOnly", () => {
  it("exactly true is kept", async () => {
    expect((await codexOf({ codeInFilesOnly: true }))?.codeInFilesOnly).toBe(true);
  });
  it.each([["missing", undefined], ["false", false], ["the string true", "true"], ["1", 1], ["null", null], ["an object", {}]])("%s reads as absent (false)", async (_n, v) => {
    const e = await codexOf(v === undefined ? {} : { codeInFilesOnly: v });
    expect(e).toBeDefined();
    expect(e).not.toHaveProperty("codeInFilesOnly");
    expect(e?.codeInFilesOnly === true).toBe(false);
  });
});
