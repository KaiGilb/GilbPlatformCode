// The Agent section's parts: runAgent finds the agent by name and runs one turn; AgentPanel shows the answer and, on a refusal, the platform's sentence.
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClaudeCodePlatformError } from "@kaigilb/gilbplatformcode-claude-code-client";
import { AgentPanel } from "../src/agent/AgentPanel";
import { agentErrorText, runAgent } from "../src/agent/runAgent";

const VAULT = "https://agents.example.test/vault";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const listing = () => json(200, { complete: true, records: [{ entity: `${VAULT}/e/p1`, typeUri: "t", body: { unitTag: "Agent.MyApp" } }] });

describe("runAgent", () => {
  it("finds the agent by name and sends the person's text with its record address as agentEntry", async () => {
    const sendTurn = vi.fn(async () => ({ role: "assistant" as const, content: "Done.", model: "m", payer: "person-claude-code" as const }));
    const answer = await runAgent({ client: { sendTurn }, fetch: async () => listing(), appVault: VAULT, name: "Agent.MyApp", text: "Hello" });
    expect(answer).toBe("Done.");
    expect(sendTurn).toHaveBeenCalledWith([{ role: "user", content: "Hello" }], expect.objectContaining({ agentEntry: `${VAULT}/e/p1` }));
  });
  it("an agent that is not there stops before any turn, with the vault's sentence", async () => {
    const sendTurn = vi.fn();
    const e = await runAgent({ client: { sendTurn }, fetch: async () => listing(), appVault: VAULT, name: "Agent.Nope", text: "x" }).catch((x) => x);
    expect(agentErrorText(e)).toContain('No agent called "Agent.Nope"');
    expect(sendTurn).not.toHaveBeenCalled();
  });
  it("a person who may not read the vault gets the sentence that says the owner must make the agent available", async () => {
    const e = await runAgent({ client: { sendTurn: vi.fn() }, fetch: async () => json(403, { error: "forbidden" }), appVault: VAULT, name: "Agent.MyApp", text: "x" }).catch((x) => x);
    expect(agentErrorText(e)).toContain("make the agent available to you");
  });
  it("the platform's refusal of the pick is the platform's own sentence", async () => {
    const reason = "that agent's steps could not be read as you: its owner must share the whole vault, not only the agent";
    const sendTurn = vi.fn(async () => {
      throw new ClaudeCodePlatformError(400, reason, "NotYourAgent");
    });
    const e = await runAgent({ client: { sendTurn }, fetch: async () => listing(), appVault: VAULT, name: "Agent.MyApp", text: "x" }).catch((x) => x);
    expect(agentErrorText(e)).toBe(reason);
  });
});

describe("AgentPanel", () => {
  it("shows the answer", async () => {
    const run = vi.fn(async () => "The answer.");
    render(<AgentPanel buttonLabel="Ask" notReady={null} connect={null} run={run} />);
    await userEvent.type(screen.getByLabelText("Your message"), "Hi");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect((await screen.findByTestId("agent-answer")).textContent).toContain("The answer.");
    expect(run).toHaveBeenCalledWith("Hi");
  });
  it("shows the error on the page, as an alert", async () => {
    const run = vi.fn(async () => {
      throw new ClaudeCodePlatformError(400, "that record could not be read as you", "NotYourAgent");
    });
    render(<AgentPanel buttonLabel="Ask" notReady={null} connect={null} run={run} />);
    await userEvent.type(screen.getByLabelText("Your message"), "Hi");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("that record could not be read as you"));
    expect(screen.queryByTestId("agent-answer")).toBeNull();
  });
  it("says what to set when a setting is empty, and shows the Connect panel before the agent", () => {
    const { rerender } = render(<AgentPanel buttonLabel="Ask" notReady="Set the vault." connect={<p>connect</p>} run={async () => ""} />);
    expect(screen.getByTestId("agent-not-ready").textContent).toContain("Set the vault.");
    rerender(<AgentPanel buttonLabel="Ask" notReady={null} connect={<p>connect</p>} run={async () => ""} />);
    expect(screen.getByTestId("agent-connect").textContent).toContain("connect");
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
  });
});
